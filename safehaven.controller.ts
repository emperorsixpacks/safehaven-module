import { Controller, Post, Body, Get, Query } from '@nestjs/common';
import { SafeHavenService } from './safehaven.service';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { CreateSubAccountDto } from './dto/create-sub-account.dto';
import { NameEnquiryDto } from './dto/name-enquiry.dto';
import { SafeHavenTransferDto } from './dto/transfer.dto';
import { CreateVirtualAccountDto } from './dto/create-virtual-account.dto';
import { CreateSafeHavenAccountDto } from './dto/create-account.dto';
import { InitiateVerificationDto } from './dto/initiate-verification.dto';
import { ValidateVerificationDto } from './dto/validate-verification.dto';
import { GetTransfersDto, GetAccountsDto } from './dto/get-transfers.dto';

@ApiTags('SafeHaven')
@Controller('safehaven')
export class SafeHavenController {
  constructor(private readonly safeHavenService: SafeHavenService) {}

  @Post('sub-account')
  @ApiOperation({ summary: 'Create a new SafeHaven sub-account' })
  @ApiResponse({ status: 201, description: 'Sub-account created successfully' })
  async createSubAccount(@Body() dto: CreateSubAccountDto) {
    return this.safeHavenService.createSubAccount(dto);
  }

  @Get('banks')
  @ApiOperation({ summary: 'Get list of supported banks' })
  @ApiResponse({ status: 200, description: 'List of banks' })
  async getBankList() {
    const res = await this.safeHavenService.getBankList();
    if (res && res.data) {
      const response: any = [];
      res.data.forEach((row) => {
        response.push({
          institutionCode: row.bankCode,
          institutionName: row.name,
        });
      });
      return response;
    }
    return null;
  }

  @Post('name-enquiry')
  @ApiOperation({ summary: 'Perform bank account name enquiry' })
  @ApiResponse({ status: 200, description: 'Account details found' })
  async nameEnquiry(@Body() dto: NameEnquiryDto) {
    return this.safeHavenService.nameEnquiry(dto.bankCode, dto.accountNumber);
  }

  @Post('transfer')
  @ApiOperation({ summary: 'Initiate a funds transfer' })
  @ApiResponse({ status: 201, description: 'Transfer initiated' })
  async transfer(@Body() dto: SafeHavenTransferDto) {
    return this.safeHavenService.transfer(dto);
  }

  @Post('virtual-account')
  @ApiOperation({ summary: 'Create a dynamic virtual account' })
  @ApiResponse({ status: 201, description: 'Virtual account created' })
  async createVirtualAccount(@Body() dto: CreateVirtualAccountDto) {
    return this.safeHavenService.createVirtualAccount(dto);
  }

  @Post('account')
  @ApiOperation({ summary: 'Create a new settlement account' })
  @ApiResponse({ status: 201, description: 'Account created' })
  async createAccount(@Body() dto: CreateSafeHavenAccountDto) {
    return this.safeHavenService.createAccount(dto);
  }

  @Post('verify-identity')
  @ApiOperation({ summary: 'Initiate identity verification' })
  @ApiResponse({ status: 201, description: 'Verification initiated' })
  async initiateVerification(@Body() dto: InitiateVerificationDto) {
    return this.safeHavenService.initiateVerification(dto);
  }

  @Post('validate-identity')
  @ApiOperation({ summary: 'Validate identity verification challenge' })
  @ApiResponse({ status: 200, description: 'Identity validated' })
  async validateVerification(@Body() dto: ValidateVerificationDto) {
    return this.safeHavenService.validateVerification(dto);
  }

  @Get('transfers')
  @ApiOperation({ summary: 'Get transfer history from SafeHaven' })
  @ApiResponse({ status: 200, description: 'Transfer history retrieved' })
  async getTransfers(@Query() query: GetTransfersDto) {
    return this.safeHavenService.getTransfers(query);
  }

  @Get('accounts')
  @ApiOperation({ summary: 'Get SafeHaven accounts' })
  @ApiResponse({ status: 200, description: 'Accounts retrieved' })
  async getAccounts(@Query() query: GetAccountsDto) {
    return this.safeHavenService.getSubAccounts(
      query.page ?? 0,
      query.limit ?? 100,
      query.isSubAccount ?? true,
    );
  }

  @Post('sub')
  @ApiOperation({ summary: 'Get SafeHaven sub-accounts' })
  @ApiResponse({ status: 200, description: 'Sub-accounts retrieved' })
  async getSubAccounts() {
    return this.safeHavenService.getSubAccounts();
  }
}
