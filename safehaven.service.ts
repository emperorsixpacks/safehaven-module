import { Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { JwtService } from '@nestjs/jwt';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class SafeHavenService {
  private readonly logger = new Logger(SafeHavenService.name);
  private readonly baseUrl: string;
  private readonly clientId: string;
  private readonly ibsClientId: string;
  private readonly debitAccountNumber: string;
  private readonly bankCode: string;

  private accessToken: string | null = null;
  private tokenExpiresAt: number | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly jwtService: JwtService,
  ) {
    this.baseUrl = this.configService.get<string>('SAFEHAVEN_BASE_URL')!;
    this.clientId = this.configService.get<string>('SAFEHAVEN_CLIENT_ID')!;
    this.ibsClientId = this.configService.get<string>(
      'SAFEHAVEN_IBS_CLIENT_ID',
    )!;
    this.debitAccountNumber = this.configService.get<string>(
      'SAFEHAVEN_DEBIT_ACCOUNT_NUMBER',
    )!;
    this.bankCode = this.configService.get<string>('SAFEHAVEN_BANK_CODE')!;
  }
  /**
   * Generates or retrieves a valid OAuth2 token.
   */
  async getAccessToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (
      this.accessToken &&
      this.tokenExpiresAt &&
      now < this.tokenExpiresAt - 60
    ) {
      return this.accessToken;
    }

    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/oauth2/token`,
          {
            grant_type: 'client_credentials',
            client_id: this.clientId,
            client_assertion: this.ibsClientId,
            client_assertion_type:
              'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          },
          {
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
            },
          },
        ),
      );

      this.accessToken = response.data.access_token;
      this.tokenExpiresAt = now + (response.data.expires_in || 3600);
      return this.accessToken as string;
    } catch (error) {
      this.logger.error(
        'Failed to generate SafeHaven token',
        error.response?.data || error.message,
      );
      throw new HttpException(
        'Failed to authenticate with SafeHaven',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Creates a sub-account (individual).
   */
  async createSubAccount(data: {
    phoneNumber: string;
    emailAddress: string;
    externalReference: string;
    identityType: 'NIN' | 'vNIN' | 'BVN' | 'BVNUSSD' | 'vID';
    identityNumber?: string;
    identityId?: string;
    otp?: string;
    callbackUrl?: string;
    autoSweep?: boolean;
  }) {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/accounts/v2/subaccount`,
          {
            phoneNumber: data.phoneNumber,
            emailAddress: data.emailAddress,
            externalReference: data.externalReference,
            identityType: data.identityType,
            identityNumber: data.identityNumber,
            identityId: data.identityId,
            otp: data.otp,
            callbackUrl: data.callbackUrl,
            autoSweep: data.autoSweep ?? false,
          },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              ClientID: this.ibsClientId,
              'Content-Type': 'application/json',
            },
          },
        ),
      );
      return response.data;
    } catch (error) {
      this.logger.error(
        'Failed to create sub-account',
        error.response?.data || error.message,
      );
      throw new HttpException(
        error.response?.data?.message || 'Failed to create sub-account',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Retrieves the list of banks.
   */
  async getBankList() {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${this.baseUrl}/transfers/banks`, {
          headers: {
            Authorization: `Bearer ${token}`,
            ClientID: this.ibsClientId,
            'Content-Type': 'application/json',
          },
        }),
      );
      return response.data;
    } catch (error) {
      this.logger.error(
        'Failed to get bank list',
        error.response?.data || error.message,
      );
      throw new HttpException(
        error.response?.data?.message || 'Failed to retrieve bank list',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Creates a virtual account for accepting payments.
   */
  async createVirtualAccount(data: {
    validFor: number;
    callbackUrl: string;
    amount: number;
    amountControl: 'Fixed' | 'UnderPayment' | 'OverPayment';
    bankCode?: string;
    accountNumber?: string;
    externalReference?: string;
  }) {
    this.logger.log(
      `Creating virtual account: amount=${data.amount} NGN, amountControl=${data.amountControl}, validFor=${data.validFor}s, callbackUrl=${data.callbackUrl}`,
    );

    const token = await this.getAccessToken();

    const requestBody = {
      validFor: data.validFor || 3600,
      callbackUrl: data.callbackUrl || null,
      settlementAccount: {
        bankCode: data.bankCode || this.bankCode,
        accountNumber: data.accountNumber || this.debitAccountNumber,
      },
      amountControl: data.amountControl || 'OverPayment',
      amount: data.amount,
      externalReference: data.externalReference,
    };

    this.logger.log(
      `Virtual account request payload: ${JSON.stringify(requestBody)}`,
    );

    try {
      const response = await firstValueFrom(
        this.httpService.post(`${this.baseUrl}/virtual-accounts`, requestBody, {
          headers: {
            Authorization: `Bearer ${token}`,
            ClientID: this.ibsClientId,
            'Content-Type': 'application/json',
          },
        }),
      );

      this.logger.log(
        `Virtual account response: ${JSON.stringify(response.data)}`,
      );

      const account = response.data?.data || response.data;
      this.logger.log(
        `Virtual account created: accountNumber=${account?.accountNumber}, accountName=${account?.accountName}, bankName=${account?.bankName}`,
      );

      return response.data;
    } catch (error) {
      this.logger.error(
        `Failed to create virtual account (amount=${data.amount} NGN): ${error.response?.data?.message || error.message}`,
        error.response?.data,
      );
      throw new HttpException(
        error.response?.data?.message || 'Failed to create virtual account',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Performs name enquiry for a bank account.
   */
  async nameEnquiry(bankCode: string, accountNumber: string) {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/transfers/name-enquiry`,
          { bankCode, accountNumber },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              ClientID: this.ibsClientId,
              'Content-Type': 'application/json',
            },
          },
        ),
      );
      return response.data;
    } catch (error) {
      const upstreamError =
        error.response?.data || error.message || 'Unknown error';
      this.logger.error(
        `SafeHaven Name Enquiry failed: ${JSON.stringify(upstreamError)}`,
      );
      const status = error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const message =
        typeof upstreamError === 'object' && upstreamError !== null
          ? upstreamError.message ||
            upstreamError.error ||
            'Name enquiry failed'
          : 'Name enquiry failed';
      throw new HttpException(message, status);
    }
  }

  /**
   * Initiates a funds transfer.
   */
  async transfer(data: {
    beneficiaryBankCode: string;
    beneficiaryAccountNumber: string;
    amount: number;
    narration: string;
    paymentReference: string;
    saveBeneficiary?: boolean;
    debitAccountNumber?: string;
  }) {
    // 1. Perform Name Enquiry to get sessionId
    const nameEnquiryResult = await this.nameEnquiry(
      data.beneficiaryBankCode,
      data.beneficiaryAccountNumber,
    );
    const sessionId = nameEnquiryResult.data.sessionId;

    // 2. Execute Transfer
    const token = await this.getAccessToken();
    const requestBody = {
      nameEnquiryReference: sessionId,
      beneficiaryBankCode: data.beneficiaryBankCode,
      beneficiaryAccountNumber: data.beneficiaryAccountNumber,
      amount: data.amount,
      saveBeneficiary: data.saveBeneficiary || false,
      narration: data.narration,
      debitAccountNumber: data.debitAccountNumber || this.debitAccountNumber,
    };
    this.logger.log(
      `SafeHaven transfer request: ${JSON.stringify(requestBody)}`,
    );
    try {
      const response = await firstValueFrom(
        this.httpService.post(`${this.baseUrl}/transfers`, requestBody, {
          headers: {
            Authorization: `Bearer ${token}`,
            ClientID: this.ibsClientId,
            'Content-Type': 'application/json',
          },
        }),
      );

      // SafeHaven can return HTTP 200 with business errors in the body
      const body = response.data;
      if (
        body &&
        (body.statusCode === 400 ||
          (body.responseCode && body.responseCode !== '00'))
      ) {
        this.logger.error(
          `SafeHaven Transfer rejected by API: ${JSON.stringify(body)}`,
        );
        throw new HttpException(
          body.message || 'Transfer rejected by SafeHaven',
          HttpStatus.BAD_REQUEST,
        );
      }

      return body;
    } catch (error) {
      this.logger.error(
        'SafeHaven Transfer failed',
        error.response?.data || error.message,
      );
      throw new HttpException(
        error.response?.data?.message || 'Transfer failed',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Creates a new account under the profile.
   */
  async createAccount(data: {
    accountType: 'Savings' | 'Current';
    suffix: string;
    metadata?: any;
  }) {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/accounts`,
          {
            accountType: data.accountType,
            suffix: data.suffix,
            metadata: data.metadata,
          },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              ClientID: this.ibsClientId,
              'Content-Type': 'application/json',
            },
          },
        ),
      );
      return response.data;
    } catch (error) {
      this.logger.error(
        'Failed to create account',
        error.response?.data || error.message,
      );
      throw new HttpException(
        error.response?.data?.message || 'Failed to create account',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Initiates identity verification.
   */
  async initiateVerification(data: {
    type: 'BVN' | 'NIN' | 'vNIN' | 'BVNUSSD' | 'CAC' | 'CREDITCHECK';
    number: string;
    debitAccountNumber: string;
    otp?: string; // Only for BVNUSSD
    verifierId?: string; // Only for vNIN
    provider?: string; // Only for CREDITCHECK
    async?: boolean; // Only for CREDITCHECK
  }) {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/identity/v2`,
          {
            type: data.type,
            number: data.number,
            debitAccountNumber: data.debitAccountNumber,
            otp: data.otp,
            verifierId: data.verifierId,
            provider: data.provider,
            async: data.async,
          },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              ClientID: this.ibsClientId,
              'Content-Type': 'application/json',
            },
          },
        ),
      );
      return response.data;
    } catch (error) {
      this.logger.error(
        'Failed to initiate verification',
        error.response?.data || error.message,
      );
      throw new HttpException(
        error.response?.data?.message || 'Failed to initiate verification',
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Validates identity verification.
   */
  async validateVerification(data: {
    identityId: string;
    type: 'BVN' | 'NIN';
    otp: string;
  }) {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.post(
          `${this.baseUrl}/identity/v2/validate`,
          {
            identityId: data.identityId,
            type: data.type,
            otp: data.otp,
          },
          {
            headers: {
              Authorization: `Bearer ${token}`,
              ClientID: this.ibsClientId,
              'Content-Type': 'application/json',
            },
          },
        ),
      );
      return response.data;
    } catch (error) {
      this.logger.error(
        `Failed to validate verification: ${JSON.stringify(error.response?.data || error.message || 'Unknown error')}`,
      );
      const status = error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const upstreamError = error.response?.data || error.message;
      const message =
        typeof upstreamError === 'object' && upstreamError !== null
          ? upstreamError.message ||
            upstreamError.error ||
            'Failed to validate verification'
          : 'Failed to validate verification';
      throw new HttpException(message, status);
    }
  }
  async getSubAccounts(page = 0, limit = 100, isSubAccount = true) {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${this.baseUrl}/accounts`, {
          params: { page, limit, isSubAccount: true },
          headers: {
            Authorization: `Bearer ${token}`,
            ClientID: this.ibsClientId,
            'Content-Type': 'application/json',
          },
        }),
      );
      return response.data;
    } catch (error) {
      this.logger.error(
        `Failed to fetch sub-accounts: ${JSON.stringify(error.response?.data || error.message || 'Unknown error')}`,
      );
      const status = error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const upstreamError = error.response?.data || error.message;
      const message =
        typeof upstreamError === 'object' && upstreamError !== null
          ? upstreamError.message ||
            upstreamError.error ||
            'Failed to fetch sub-accounts'
          : 'Failed to fetch sub-accounts';
      throw new HttpException(message, status);
    }
  }

  async getTransfers(params: {
    accountId: string;
    page?: number;
    limit?: number;
    status?: string;
    accountNumber?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const token = await this.getAccessToken();
    try {
      const response = await firstValueFrom(
        this.httpService.get(`${this.baseUrl}/transfers`, {
          params,
          headers: {
            Authorization: `Bearer ${token}`,
            ClientID: this.ibsClientId,
            'Content-Type': 'application/json',
          },
        }),
      );
      return response.data;
    } catch (error) {
      this.logger.error(
        `Failed to fetch transfers: ${JSON.stringify(error.response?.data || error.message || 'Unknown error')}`,
      );
      const status = error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR;
      const upstreamError = error.response?.data || error.message;
      const message =
        typeof upstreamError === 'object' && upstreamError !== null
          ? upstreamError.message ||
            upstreamError.error ||
            'Failed to fetch transfers'
          : 'Failed to fetch transfers';
      throw new HttpException(message, status);
    }
  }
}
