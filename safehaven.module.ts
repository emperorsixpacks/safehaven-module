import { Module, Global } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { JwtModule } from '@nestjs/jwt';
import { SafeHavenService } from './safehaven.service';
import { SafeHavenWebhookService } from './safehaven-webhook.service';
import { SafeHavenController } from './safehaven.controller';
import { NotificationsModule } from '../merchants/notifications/notifications.module';
import { MailModule } from '../mail/mail.module';

@Global()
@Module({
  imports: [
    HttpModule,
    JwtModule.register({}),
    NotificationsModule,
    MailModule,
  ],
  providers: [SafeHavenService, SafeHavenWebhookService],
  controllers: [SafeHavenController],
  exports: [SafeHavenService, SafeHavenWebhookService],
})
export class SafeHavenModule {}
