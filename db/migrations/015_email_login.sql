-- Members can sign in with a 6-digit code by email as well as on WhatsApp.
--
--   * users.email_verified_at: set when a member signs in with an email code. A member
--     is signed in when their phone or their email is verified, and every member account
--     has both an email and a WhatsApp number (asked once, right after the first sign-in).
--     A number typed after an email sign-in stays unverified (phone_verified_at NULL) until
--     they sign in with WhatsApp once, so it never links someone else's enquiries.
--   * otp_codes: a code is for a phone or for an email.
ALTER TABLE users ADD COLUMN email_verified_at DATETIME(3) NULL AFTER email;

ALTER TABLE otp_codes
  MODIFY phone VARCHAR(20) CHARACTER SET ascii NULL,
  ADD COLUMN email VARCHAR(254) NULL AFTER phone,
  ADD KEY otp_codes_email_idx (email, created_at);
