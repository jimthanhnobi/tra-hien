import type { components, paths } from "./generated/schema";

type Assert<T extends true> = T;

type CsrfRes = paths["/api/v1/account/auth/csrf"]["get"]["responses"][200]["content"]["application/json"];
type RegisterReq = paths["/api/v1/account/auth/register"]["post"]["requestBody"]["content"]["application/json"];
type RegisterRes = paths["/api/v1/account/auth/register"]["post"]["responses"][201]["content"]["application/json"];
type LoginReq = paths["/api/v1/account/auth/login"]["post"]["requestBody"]["content"]["application/json"];
type LoginRes = paths["/api/v1/account/auth/login"]["post"]["responses"][200]["content"]["application/json"];
type ForgotReq = paths["/api/v1/account/auth/forgot-password"]["post"]["requestBody"]["content"]["application/json"];
type ForgotRes = paths["/api/v1/account/auth/forgot-password"]["post"]["responses"][202]["content"]["application/json"];
type ResetReq = paths["/api/v1/account/auth/reset-password"]["post"]["requestBody"]["content"]["application/json"];
type ChangePasswordReq = paths["/api/v1/account/auth/change-password"]["post"]["requestBody"]["content"]["application/json"];
type VerifyEmailReq = paths["/api/v1/account/auth/verify-email"]["post"]["requestBody"]["content"]["application/json"];
type VerifyEmailRes = paths["/api/v1/account/auth/verify-email"]["post"]["responses"][200]["content"]["application/json"];
type CompleteProfileReq = paths["/api/v1/account/auth/complete-profile"]["post"]["requestBody"]["content"]["application/json"];
type CompleteProfileRes = paths["/api/v1/account/auth/complete-profile"]["post"]["responses"][201]["content"]["application/json"];
type SendVerifyRes = paths["/api/v1/account/profile/send-email-verification"]["post"]["responses"][202]["content"]["application/json"];
type PatchProfileReq = paths["/api/v1/account/profile"]["patch"]["requestBody"]["content"]["application/json"];
type ProfileView = components["schemas"]["AccountProfileView"];
type AddressView = components["schemas"]["AccountAddressView"];
type OrderSummaryView = components["schemas"]["AccountOrderSummaryView"];
type OrderDetailView = components["schemas"]["AccountOrderDetailView"];
type VerifyAccountPhoneReq = paths["/api/v1/admin/customers/{id}/verify-account-phone"]["post"]["requestBody"]["content"]["application/json"];
type VerifyAccountPhoneRes = paths["/api/v1/admin/customers/{id}/verify-account-phone"]["post"]["responses"][200]["content"]["application/json"];

export type AccountContractAssertions = [
  Assert<CsrfRes extends components["schemas"]["CsrfResponse"] ? true : false>,
  Assert<{ phone: string; fullName: string; password: string } extends RegisterReq ? true : false>,
  Assert<RegisterRes extends components["schemas"]["AccountAuthResponse"] ? true : false>,
  Assert<{ phone: string; password: string } extends LoginReq ? true : false>,
  Assert<LoginRes extends components["schemas"]["AccountAuthResponse"] ? true : false>,
  Assert<204 extends keyof paths["/api/v1/account/auth/logout"]["post"]["responses"] ? true : false>,
  Assert<{ email: string } extends ForgotReq ? true : false>,
  Assert<ForgotRes extends components["schemas"]["AccountActionAcceptedResponse"] ? true : false>,
  Assert<404 extends keyof paths["/api/v1/account/auth/forgot-password"]["post"]["responses"] ? false : true>,
  Assert<{ token: string; newPassword: string } extends ResetReq ? true : false>,
  Assert<204 extends keyof paths["/api/v1/account/auth/reset-password"]["post"]["responses"] ? true : false>,
  Assert<{ currentPassword: string; newPassword: string } extends ChangePasswordReq ? true : false>,
  Assert<204 extends keyof paths["/api/v1/account/auth/change-password"]["post"]["responses"] ? true : false>,
  Assert<{ token: string } extends VerifyEmailReq ? true : false>,
  Assert<VerifyEmailRes extends components["schemas"]["AccountEmailVerifiedResponse"] ? true : false>,
  Assert<302 extends keyof paths["/api/v1/account/auth/google/start"]["get"]["responses"] ? true : false>,
  Assert<302 extends keyof paths["/api/v1/account/auth/google/callback"]["get"]["responses"] ? true : false>,
  Assert<{ phone: string; fullName: string } extends CompleteProfileReq ? true : false>,
  Assert<CompleteProfileRes extends components["schemas"]["AccountAuthResponse"] ? true : false>,
  Assert<SendVerifyRes extends components["schemas"]["AccountActionAcceptedResponse"] ? true : false>,
  // PATCH profile cannot edit phone in Phase 2
  Assert<"phone" extends keyof PatchProfileReq ? false : true>,
  Assert<"phoneE164" extends keyof PatchProfileReq ? false : true>,
  Assert<"fullName" extends keyof PatchProfileReq ? true : false>,
  Assert<"email" extends keyof PatchProfileReq ? true : false>,
  // Account addresses & orders responses
  Assert<paths["/api/v1/account/addresses"]["get"]["responses"][200]["content"]["application/json"][number] extends AddressView ? true : false>,
  Assert<paths["/api/v1/account/orders"]["get"]["responses"][200]["content"]["application/json"]["items"][number] extends OrderSummaryView ? true : false>,
  Assert<paths["/api/v1/account/orders/{code}"]["get"]["responses"][200]["content"]["application/json"] extends OrderDetailView ? true : false>,
  Assert<paths["/api/v1/account/orders/{code}/cancel"]["post"]["responses"][200]["content"]["application/json"] extends OrderDetailView ? true : false>,
  // Admin verify-account-phone contract
  Assert<{ note: string; rowVersion?: string | null } extends VerifyAccountPhoneReq ? true : false>,
  Assert<VerifyAccountPhoneRes extends components["schemas"]["CustomerDetailView"] ? true : false>,
  // Zero secrets or internal cost fields
  Assert<"passwordHash" extends keyof ProfileView ? false : true>,
  Assert<"securityStamp" extends keyof ProfileView ? false : true>,
  Assert<"providerKey" extends keyof ProfileView ? false : true>,
  Assert<"internalNote" extends keyof OrderDetailView ? false : true>,
  Assert<"unitCostVnd" extends keyof OrderDetailView["lines"][number] ? false : true>,
  Assert<"google" | "zalo" extends ProfileView["linkedProviders"][number] ? true : false>
];
