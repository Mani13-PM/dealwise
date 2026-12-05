# DW-20: buyer sign up and sign in

Step 4 · branch `feat/dw-20-buyer-accounts` · migration
`0006_dw20_buyer_accounts` · module `src/lib/buyers`.

**Goal.** Buyers can make an account with email and password and sign in.
A signed-in buyer is linked to their own customer record, so the assistant
can greet them and use their saved sizes. Guests can still chat and buy.

## Pseudocode

```
CONSTANTS: SCRYPT N=2^15, r=8, p=1, keylen 64, salt 16 bytes
           BUYER_COOKIE "dw_buyer", 30 days, HttpOnly, Secure, SameSite=Lax
           SIGN_IN_LIMIT 5 per 15 minutes per (IP hash, email hash)

ALGORITHM: signUp(merchantId, {name, email, password})
  email ← normaliseEmail(email); IF null THEN RAISE invalid_email
  IF password length < 10 OR > 200 THEN RAISE weak_password
  IF account with (merchant, email) exists THEN RAISE account_exists     // "Sign in instead"
  TX {
    existing ← findCustomerByVerifiedIdentity({email})
    IF existing THEN
        // G2: never attach to someone else's history. Fresh customer, email left empty.
        customer ← INSERT customers(name, email NULL, type new)
    ELSE
        customer ← INSERT customers(name, email, type new)
    account ← INSERT buyer_accounts(email, hash(password), name, customer.id)
  }
  RETURN startSession(account)

ALGORITHM: signIn(merchantId, {email, password}, ip)
  IF NOT hit("signin:<hash ip>:<hash email>", 5 per 15 min) THEN RAISE too_many_attempts
  account ← find by (merchant, normaliseEmail(email))
  hashToCheck ← account?.password_hash ?? DUMMY_HASH          // same time whether or not it exists
  ok ← scryptVerify(password, hashToCheck) using timingSafeEqual
  IF NOT account OR NOT ok THEN RAISE bad_credentials          // one message for both
  UPDATE last_sign_in_at
  RETURN startSession(account)

ALGORITHM: startSession(account)
  token ← sign({sub: "buyer:" + account.id, v: account.session_version, exp: now + 30 days})
          // same HMAC format as the seller session, different cookie and `sub` prefix
  set BUYER_COOKIE = token
  conv ← web conversation for this visitor
  IF conv THEN linkCustomer(conv, account.customerId)          // their own record only

ALGORITHM: readBuyerSession(request)
  payload ← verify(BUYER_COOKIE); IF null THEN RETURN null
  account ← find by id; IF none OR account.session_version ≠ payload.v THEN RETURN null
  RETURN {accountId, customerId, name, email}

ALGORITHM: signOut()
  clear BUYER_COOKIE
  rotate dw_visitor to a new random id                          // G1: the next person on this
                                                                // browser starts a new chat and bag

SEED: for each fictional demo customer with an email
  upsert a buyer account (email, hash(DEMO_BUYER_PASSWORD), customer_id = that customer)
  skip if DEMO_BUYER_PASSWORD is unset (sign-in for demo buyers is off, and the README says so)
```

Pages: `/account/sign-in`, `/account/sign-up`, `/account` (name, past
orders, Sign out). Forms are server actions with CSRF protection from
same-origin checks.

## Edge cases

- Sign-up with a seeded customer's email → a new, empty account. The
  assistant shows no history (G2).
- Signed in on two devices → both work. Changing the password bumps
  `session_version`, which signs out both (no password-change page in scope).
- Forgotten password → there's no email sending, so no reset (G25).

## Tests

1. Sign up, sign out, sign in. The cookie is HttpOnly, Secure and SameSite=Lax.
2. Wrong password and unknown email give the same error, in similar time.
3. The 6th attempt in 15 minutes is refused.
4. Sign-up with an existing customer's email doesn't link to that customer,
   and chat shows no history.
5. A signed-in demo buyer's chat gets `get_my_customer_context` with their
   name and saved sizes.
6. Sign-out rotates the visitor cookie; the old conversation and bag aren't
   visible any more.
7. A tampered or expired cookie → treated as a guest.

Complexity: scrypt costs about 50–100 ms per sign-in by design; everything
else is O(1). Gaps: G1, G2, G25.
