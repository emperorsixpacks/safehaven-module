import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { SafeHavenWebhookDto } from './dto/webhook.dto';
import { SafeHavenService } from './safehaven.service';
import { NotificationsService } from '../merchants/notifications/notifications.service';
import { MailService } from '../mail/mail.service';

@Injectable()
export class SafeHavenWebhookService {
  private readonly logger = new Logger(SafeHavenWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly safehavenService: SafeHavenService,
    private readonly mailService: MailService,
  ) {}

  /**
   * Process SafeHaven webhook event
   * This is the entry point for all SafeHaven notifications (transfers, inflows, etc.)
   */
  async processWebhook(payload: SafeHavenWebhookDto) {
    this.logger.log(`Received SafeHaven webhook: ${JSON.stringify(payload)}`);

    // SafeHaven webhooks can use 'type' or 'event' key depending on the version or event source
    const eventType = payload.type || payload.event;
    const { data } = payload;
    const { status, amount } = data;

    // Support both 'paymentReference' (standard for VAccounts) and 'reference' (common for Inflows)
    const paymentReference = data.paymentReference || data.reference;
    const externalReference = data.externalReference;

    // SCENARIO 1: Subaccount Inflow
    // This happens when an OTC user transfers NGN into their private SafeHaven subaccount.
    // We listen for this to automatically move the funds to our issuance account for token settlement.
    if (eventType === 'subaccount.inflow') {
      return this.handleSubAccountInflow(payload);
    }

    if (!paymentReference) {
      this.logger.warn('Webhook received without paymentReference');
      return { status: 'ignored', message: 'Missing paymentReference' };
    }

    try {
      // PHASE 1: Find the corresponding transaction in our database
      // We check Onramp, Offramp, Bridge, and OTC transactions until we find a match.
      let transaction: any = null;
      let transactionType: 'onramp' | 'offramp' | 'bridge' | 'otc' = 'onramp';

      const creditAccountNumber = data?.creditAccountNumber;
      const safehavenId = (data as any)?.virtualAccount;

      // Handle Virtual Account Transfers (NIBSS)
      // These often have external references, so we lookup by the assigned virtual account number.
      if (
        eventType === 'virtualAccount.transfer' &&
        (creditAccountNumber || safehavenId)
      ) {
        transaction = await this.prisma.onrampTransaction.findFirst({
          where: {
            OR: [
              {
                safehavenAccount: {
                  path: ['_id'],
                  equals: safehavenId,
                },
              },
              {
                depositAccount: {
                  path: ['accountNumber'],
                  equals: creditAccountNumber,
                },
              },
              {
                safehavenAccount: {
                  path: ['accountNumber'],
                  equals: creditAccountNumber,
                },
              },
            ],
            status: { not: 'COMPLETED' },
          },
          orderBy: { createdAt: 'desc' },
        });

        // Check Merchant Onramp
        if (!transaction) {
          transaction = await this.prisma.merchantOnrampTransaction.findFirst({
            where: {
              depositAccount: {
                path: ['accountNumber'],
                equals: creditAccountNumber,
              },
              status: { not: 'COMPLETED' },
            },
            include: {
              merchant: {
                include: { bankAccount: true },
              },
            },
            orderBy: { createdAt: 'desc' },
          });
          if (transaction) {
            transactionType = 'onramp';
            transaction._isMerchant = true;
          }
        }

        // Check Offramp Transactions by SafeHaven account
        if (!transaction) {
          transaction = await this.prisma.offrampTransaction.findFirst({
            where: {
              OR: [
                {
                  safehavenAccount: {
                    path: ['_id'],
                    equals: safehavenId,
                  },
                },
                {
                  safehavenAccount: {
                    path: ['accountNumber'],
                    equals: creditAccountNumber,
                  },
                },
              ],
              status: { not: 'COMPLETED' },
            },
            orderBy: { createdAt: 'desc' },
          });
          if (transaction) {
            transactionType = 'offramp';
          }
        }

        // Check Merchant Offramp
        if (!transaction) {
          transaction = await this.prisma.merchantOfframpTransaction.findFirst({
            where: {
              status: { not: 'COMPLETED' },
            },
            include: {
              merchant: {
                include: { bankAccount: true },
              },
            },
            orderBy: { createdAt: 'desc' },
          });
          if (transaction) {
            transactionType = 'offramp';
            transaction._isMerchant = true;
          }
        }

        // Save the external payment reference for audit trails
        if (transaction) {
          if (transaction._isMerchant) {
            if (!transaction.paymentReference) {
              await this.prisma.merchantOnrampTransaction
                .update({
                  where: { id: transaction.id },
                  data: { paymentReference: paymentReference },
                })
                .catch((e) =>
                  this.logger.warn(
                    `Failed to save merchant paymentReference: ${e.message}`,
                  ),
                );
            }
          } else {
            const metadata = (transaction.metadata as any) || {};
            if (!metadata.externalPaymentReference) {
              metadata.externalPaymentReference = paymentReference;
              await this.prisma.onrampTransaction
                .update({
                  where: { id: transaction.id },
                  data: { metadata },
                })
                .catch((e) =>
                  this.logger.warn(
                    `Failed to save user paymentReference to metadata: ${e.message}`,
                  ),
                );
            }
          }
        }
      }

      // FALLBACK: Lookup by exact reference
      // This is used for Offramp, Bridge, and OTC where we provide the reference to SafeHaven.
      if (!transaction) {
        transaction = await this.prisma.onrampTransaction.findUnique({
          where: { reference: paymentReference },
        });
        transactionType = 'onramp';
      }

      if (!transaction) {
        transaction = await this.prisma.merchantOnrampTransaction.findUnique({
          where: { reference: paymentReference },
          include: {
            merchant: {
              include: { bankAccount: true },
            },
          },
        });
        if (transaction) {
          transactionType = 'onramp';
          transaction._isMerchant = true;
        }
      }

      if (!transaction) {
        transaction = await this.prisma.offrampTransaction.findUnique({
          where: { reference: paymentReference },
        });
        transactionType = 'offramp';
      }

      if (!transaction) {
        transaction = await this.prisma.merchantOfframpTransaction.findUnique({
          where: { reference: paymentReference },
          include: {
            merchant: {
              include: { bankAccount: true },
            },
          },
        });
        if (transaction) {
          transactionType = 'offramp';
          transaction._isMerchant = true;
        }
      }

      if (!transaction) {
        transaction = await this.prisma.bridgeTransaction.findUnique({
          where: { reference: paymentReference },
        });
        if (transaction) {
          transactionType = 'bridge';
        }
      }

      if (!transaction) {
        // If it starts with otc_, it's definitely an OTC transaction
        const uuidRegex =
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (
          (externalReference && externalReference.startsWith('otc_')) ||
          (externalReference && uuidRegex.test(externalReference))
        ) {
          transaction = await this.prisma.otcTransaction.findUnique({
            where: { reference: externalReference },
          });
          if (transaction) {
            transactionType = 'otc';
          }
        } else if (
          (paymentReference && paymentReference.startsWith('otc_')) ||
          (paymentReference && uuidRegex.test(paymentReference))
        ) {
          transaction = await this.prisma.otcTransaction.findUnique({
            where: { reference: paymentReference },
          });
          if (transaction) {
            transactionType = 'otc';
          }
        } else {
          // Fallback for older or other types
          transaction = await this.prisma.otcTransaction.findUnique({
            where: { reference: externalReference || paymentReference },
          });
          if (transaction) {
            transactionType = 'otc';
          }
        }
      }

      // If no transaction is found, log it and ignore.
      if (!transaction) {
        this.logger.warn(
          `Transaction not found for reference: ${paymentReference}`,
        );
        // Record the failed lookup for audit purposes
        await this.prisma.webhookEvent.create({
          data: {
            transactionType: 'onramp',
            transactionId: '00000000-0000-0000-0000-000000000000',
            reference: paymentReference,
            eventType: eventType as any,
            status: status,
            provider: 'safehaven',
            payload: payload as any,
            processed: false,
            errorMessage: 'Transaction not found',
          },
        });
        return { status: 'error', message: 'Transaction not found' };
      }

      const oldStatus = transaction.status;
      const mappedStatus = this.mapStatus(status);

      // We typically map SafeHaven 'COMPLETED' to our 'PROCESSING'
      // because we usually have one more step (e.g. issuing tokens or sending crypto).
      const internalStatus = (
        mappedStatus === 'COMPLETED' ? 'PROCESSING' : mappedStatus
      ) as 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

      // PHASE 2: Handle specific flows based on transaction type

      // AUTO-SETTLE ONRAMP -> Stablestack
      if (
        transactionType === 'onramp' &&
        mappedStatus === 'COMPLETED' &&
        oldStatus !== 'COMPLETED' &&
        oldStatus !== 'PROCESSING'
      ) {
        this.logger.log(
          `Onramp confirmed for ${paymentReference}. Moving funds to Stablestack...`,
        );

        const depositAccount = transaction.depositAccount;
        if (
          depositAccount &&
          depositAccount.accountNumber &&
          depositAccount.bankCode
        ) {
          const rawAmount = transaction.amount ?? transaction.fiatAmount;
          if (rawAmount == null) {
            this.logger.error(
              `No amount found for transaction ${paymentReference}. Cannot auto-settle.`,
            );
            return { status: 'error', message: 'Transaction amount not found' };
          }

          const transferAmount = Number(rawAmount);
          if (isNaN(transferAmount) || transferAmount <= 0) {
            this.logger.error(
              `Invalid transfer amount for ${paymentReference}: ${rawAmount}`,
            );
            return { status: 'error', message: 'Invalid amount' };
          }

          try {
            this.logger.log(
              `Waiting 2 seconds for settlement of ${paymentReference}...`,
            );
            await new Promise((resolve) => setTimeout(resolve, 2000));

            const transferPayload = {
              beneficiaryBankCode: depositAccount.bankCode,
              beneficiaryAccountNumber: depositAccount.accountNumber,
              amount: transferAmount,
              narration: `Funding: ${paymentReference}`,
              paymentReference: paymentReference,
            };
            this.logger.log(
              `SafeHaven transfer payload: ${JSON.stringify(transferPayload)}`,
            );
            const transferResult = await this.safehavenService.transfer(transferPayload);
            this.logger.log(
              `Transfer to Stablestack triggered: ${JSON.stringify(transferResult)}`,
            );
          } catch (e) {
            this.logger.error(
              `Failed to trigger Stablestack transfer for ${paymentReference}: ${e.message}. ` +
              `Amount: ${transferAmount}, Beneficiary: ${depositAccount.bankCode}/${depositAccount.accountNumber}`,
            );
          }
        }
      }

      // PHASE 3: Update our database records
      let updatedTransaction;
      if (transactionType === 'onramp') {
        const model = transaction._isMerchant
          ? this.prisma.merchantOnrampTransaction
          : this.prisma.onrampTransaction;
        updatedTransaction = await (model as any).update({
          where: { id: transaction.id },
          data: {
            status: internalStatus,
            updatedAt: new Date(),
          },
        });
      } else if (transactionType === 'offramp') {
        const model = transaction._isMerchant
          ? this.prisma.merchantOfframpTransaction
          : this.prisma.offrampTransaction;
        updatedTransaction = await (model as any).update({
          where: { id: transaction.id },
          data: {
            status: internalStatus,
            updatedAt: new Date(),
          },
        });
      } else if (transactionType === 'bridge') {
        updatedTransaction = await this.prisma.bridgeTransaction.update({
          where: { id: transaction.id },
          data: {
            status: internalStatus,
            updatedAt: new Date(),
          },
        });
      } else if (transactionType === 'otc') {
        // For OTC transactions, we update the status to processing and save the metadata
        const meta = (transaction.meta as any) || {};
        updatedTransaction = await this.prisma.otcTransaction.update({
          where: { id: transaction.id },
          data: {
            status: internalStatus as any,
            updatedAt: new Date(),
            meta: {
              ...meta,
              safehavenData: data,
              paymentReference: paymentReference,
            },
          },
        });
      }

      // PHASE 4: Log the change for audit
      await this.prisma.transactionLog.create({
        data: {
          transactionType: transactionType as any,
          transactionId: transaction.id,
          userId:
            transaction.userId || transaction.merchant?.userId || undefined,
          action: 'status_changed',
          oldStatus: oldStatus,
          newStatus: internalStatus,
          description: `Status updated via SafeHaven webhook: ${eventType}`,
          metadata: payload as any,
        },
      });

      // PHASE 5: Save as processed
      await this.prisma.webhookEvent.create({
        data: {
          transactionType: transactionType as any,
          transactionId: transaction.id,
          reference: paymentReference,
          eventType: eventType as any,
          status: status,
          provider: 'safehaven',
          payload: payload as any,
          processed: true,
          processedAt: new Date(),
        },
      });

      return { status: 'success', transactionId: transaction.id };
    } catch (error) {
      this.logger.error(
        `Error processing SafeHaven webhook: ${error.message}`,
        error.stack,
      );
      throw error;
    }
  }

  /**
   * Specifically handles funds arriving in a user's dedicated OTC subaccount.
   * This identifies the user and their pending transaction, then moves funds
   * to our system's issuance (settlement) account.
   */
  private async handleSubAccountInflow(payload: SafeHavenWebhookDto) {
    const { data } = payload;
    const destinationAccountNumber =
      data.destinationAccountNumber || data.creditAccountNumber;
    const customerId = data.metadata?.customerId;
    const eventType = payload.type || payload.event;

    this.logger.log(
      `Processing subaccount inflow for account: ${destinationAccountNumber}`,
    );

    // STEP 1: Identify the OTC User based on account number or metadata ID
    const otcUser = await this.prisma.otcUser.findFirst({
      where: {
        OR: [
          { accountNumber: destinationAccountNumber },
          { userId: customerId },
        ],
      },
    });

    if (!otcUser) {
      this.logger.warn(
        `No OTC user found for inflow to account ${destinationAccountNumber}`,
      );
      return { status: 'ignored', message: 'No OTC user found' };
    }

    // STEP 2: Find the most recent pending OTC transaction for this user
    const transaction = await this.prisma.otcTransaction.findFirst({
      where: {
        userId: otcUser.userId,
        status: 'PENDING',
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!transaction) {
      this.logger.warn(
        `No pending OTC transaction found for user ${otcUser.userId}`,
      );
      return { status: 'ignored', message: 'No pending OTC transaction' };
    }

    // STEP 3: Transfer funds from User Subaccount -> Our Issuance Account
    try {
      // The issuance bank details are stored in metadata during transaction initiation
      const meta = (transaction.meta as any) || {};
      const issuanceBankCode = meta.issuance?.bankCode;
      const issuanceAccountNumber = meta.issuance?.accountNumber;

      if (issuanceBankCode && issuanceAccountNumber) {
        const otcAmount = Number(transaction.amount);
        if (isNaN(otcAmount) || otcAmount <= 0) {
          this.logger.error(
            `Invalid OTC transfer amount for ${transaction.reference}: ${transaction.amount}`,
          );
          return { status: 'error', message: 'Invalid amount' };
        }

        // Wait for 2 seconds to ensure funds have settled in the main pool
        this.logger.log(
          `Waiting 2 seconds for settlement of ${transaction.reference}...`,
        );
        await new Promise((resolve) => setTimeout(resolve, 2000));

        // Move NGN to the settlement account
        const transferResult = await this.safehavenService.transfer({
          beneficiaryBankCode: issuanceBankCode,
          beneficiaryAccountNumber: issuanceAccountNumber,
          amount: otcAmount,
          narration: `OTC Settlement: ${transaction.reference}`,
          paymentReference: transaction.reference as any,
          debitAccountNumber: otcUser.accountNumber!,
        });

        // Set status to PROCESSING.
        await this.prisma.otcTransaction.update({
          where: { id: transaction.id },
          data: {
            status: 'PROCESSING' as any,
            meta: {
              ...meta,
              inflowPayload: payload as any,
              transferResult,
            },
          },
        });

        try {
          const user = await this.prisma.user.findUnique({
            where: { id: otcUser.userId },
            select: { email: true, contactName: true, businessName: true },
          });

          await this.mailService.sendOtcInflowNotification({
            userEmail: user?.email || 'unknown',
            userName:
              user?.contactName ||
              user?.businessName ||
              user?.email ||
              'OTC User',
            transactionId: transaction.id,
            reference: transaction.reference as string,
            amountReceived: Number(transaction.amount),
            token: transaction.token,
            quantity: Number(transaction.quantity),
            rate: Number(transaction.rate),
            network: transaction.network,
            walletAddress: transaction.address,
          });
        } catch (notifyErr: any) {
          this.logger.warn(
            `OTC inflow email notification failed: ${notifyErr.message}`,
          );
        }

        // Log for audit
        await this.prisma.transactionLog.create({
          data: {
            transactionType: 'otc',
            transactionId: transaction.id,
            userId: otcUser.userId,
            action: 'status_changed',
            oldStatus: 'PENDING',
            newStatus: 'PROCESSING',
            description: `Auto-settlement triggered via subaccount inflow: ${eventType}`,
            metadata: payload as any,
          },
        });

        return { status: 'success', transactionId: transaction.id };
      } else {
        this.logger.error(
          'OTC_ISSUANCE configuration missing in metadata and environment',
        );
        return { status: 'error', message: 'System configuration error' };
      }
    } catch (error: any) {
      this.logger.error(
        `Failed to move OTC funds for ${(transaction as any).reference}: ${error.message}`,
      );
      throw error;
    }
  }

  /**
   * Map SafeHaven status strings to our internal TransactionStatus enum
   */
  private mapStatus(
    shStatus: string,
  ): 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' {
    const status = shStatus.toLowerCase();
    if (status === 'completed' || status === 'success') return 'COMPLETED';
    if (status === 'failed' || status === 'declined') return 'FAILED';
    if (status === 'pending') return 'PENDING';
    return 'PROCESSING';
  }
}
