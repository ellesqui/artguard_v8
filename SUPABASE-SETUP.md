# ArtGuard Hub — Real Backend Setup

The code is ready for real multi-user accounts, profile discovery, chat, read state, reactions, and online/last-seen presence.

## Final Delivery staged deployment

For the Final Delivery database, Edge Function, frontend, activation, smoke-test,
STOP-condition, and rollback sequence, use the canonical runbook:
[FINAL-DELIVERY-DEPLOYMENT.md](./FINAL-DELIVERY-DEPLOYMENT.md).

Do not apply `supabase/commission-final-delivery.sql`. Apply the foundation
migration first and the activation migration only after Edge Functions and the
frontend have passed verification.

## 1. Create the Supabase project

Create a project in Supabase and open its SQL Editor.

Run the entire file:

`supabase/schema.sql`

That creates:

- `profiles`
- `conversations`
- `conversation_participants`
- `messages`
- auth profile trigger
- `get_or_create_conversation(...)`
- Row Level Security policies
- Realtime publication entries

## 2. Repair/enable profile inserts

If `Table Editor → profiles` is empty, run `supabase/profile-repair.sql` once in SQL Editor. This also adds the safe self-insert RLS policy used immediately after signup.

## 3. Add the frontend environment variables

Create:

`artguard/.env.local`

with:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
```

Use the **publishable** key supplied by Supabase. Do not use a service-role/secret key in a browser app.

## 4. Install the new dependency

From `artguard/`:

```bash
npm install
```

The project now includes:

```json
"@supabase/supabase-js": "^2.115.0"
```

## 5. Authentication

For a classroom/demo build, the easiest path is to temporarily disable email confirmation in Supabase Auth so a new signup immediately receives a session.

With email confirmation enabled:

1. Sign up.
2. Confirm the email.
3. Return to ArtGuard Hub and log in.

The auth trigger automatically creates the matching `profiles` row.

### Password strength policy

The application checks new passwords for an 8-character minimum, uppercase and
lowercase letters, a digit, a symbol, and common/repeated/sequential patterns.
The same check runs before either mock or Supabase signup. This is an
application-side check; it does not configure or prove enforcement by Supabase.

To enforce the character rules at the provider, open **Authentication → Sign In
/ Providers → Email → Password security** in the Supabase Dashboard. Set the
minimum password length to **8** and require **lowercase letters, uppercase
letters, digits, and symbols**. Supabase's current password-security
documentation warns that newly strengthened requirements can also reject
existing users' passwords during `signInWithPassword` ([password security
guide](https://supabase.com/docs/guides/auth/password-security)). Because that could
prevent existing users from logging in, do not enable the stronger provider
policy until its impact on existing accounts has been assessed. The dashboard
setting is not visible to this repository, so provider-side enforcement must
be verified in the project itself.

## 6. Testing multi-user chat

Use two separate browser sessions:

- Browser profile / normal Chrome window = Account A
- Incognito window = Account B

Create two accounts, then:

1. Sign in as A.
2. Open **Messages**.
3. Search B by name.
4. Start a conversation.
5. Send a message.
6. Sign in as B in the second session.
7. Open **Messages**.
8. The conversation and message should be present.
9. Send a reply.
10. Return to A — the reply should arrive through Realtime without manually refreshing.

Presence is also Realtime-based. While B is connected, A sees **Active now**. After B disconnects,
the profile falls back to the saved `last_seen_at` heartbeat, such as **Active 2m ago**.

### Chat profile, mute, and block controls

The conversation menu's **View Profile** action opens the existing safe public
profile page for the other conversation participant. To enable persisted
per-conversation notification mutes and server-enforced user blocking, manually
review and apply `supabase/chat-mute-and-block.sql` in the Supabase SQL Editor.
Apply it only after confirming that the project's existing database already has
the canonical `participant_low` / `participant_high` conversation columns and
the hardened `send_message(uuid, uuid, text, text, text, integer, text, text,
text)` function. Its migration prerequisites are `chat-auth-runtime-fix.sql`,
`chat-stabilization.sql`, `chat-reset-history.sql`, and
`chat-write-security-hardening.sql` in their documented dependency order.
For an existing project, verify those prerequisites are already applied; do
not rerun the base schema, old chat scripts, or unrelated migrations to install
this change.

The migration adds only per-user conversation notification preferences and
directed user-block relationships. It replaces the existing conversation
creation and message-send RPCs with compatible versions that reject a new
conversation or message if either participant has blocked the other. It does
not alter stored messages, unread-message counts, existing notification rows,
commission data, or profile data. The chat mute preference suppresses browser
chat notifications for that conversation; it does not change unread message
counts or unrelated artwork, commission, and system notifications. The app
does not create persistent notification rows for chat messages.

The application never runs this migration automatically. Verify prerequisite
functions and columns in the target project's SQL Editor before applying this
single migration, then test with two development accounts. Without applying
it, the new mute/block controls cannot load or save settings and the server
will not enforce blocking.

## Important scope note

Chat images and documents are uploaded to a private Supabase Storage bucket and referenced by the
existing messages table. They are not stored as PostgreSQL binaries. In mock mode, selected files are
local to the current browser session and are not persisted.

## Secure artwork storage (Batch A)

Run `supabase/artworks.sql` once in the Supabase SQL Editor after the base
schema/profile repair scripts. This creates:

- `public.artworks`, with owner-only RLS for artwork metadata.
- A private `artworks` Storage bucket with owner-scoped object policies.
- JPG/PNG and 40MB server-enforced Storage/database constraints.

The Shield upload path stores originals in a private bucket under an
authenticated user's folder and requests short-lived signed URLs. The current
client generates a protected derivative in the browser: enhanced and maximum
levels add a visible ArtGuard mark, while maximum also repeats a text overlay.
Canvas tiling, dynamic cloaking, and right-click blocking are client-side
deterrents only. They are not encryption, server-side transformation, DRM, or
protection against screenshots, browser tools, or a determined recipient.
Standard level does not add a watermark. Never describe these controls as
preventing copying.

If the migration has not been run, Shield uploads fail with a setup error; the
app does not fall back to local or public storage.

### Artwork publishing and Discover

To enable persisted artwork publication controls and real protected artwork in
Discover, manually review and run `supabase/artwork-publication.sql` in the
Supabase SQL Editor after `artworks.sql`, `protection.sql`,
`artist-public-portfolio.sql`, `artist-verification-admin-preview.sql`, and
`commission-deliverables-foundation.sql` have been applied. This migration is
not run by the application or build.

The migration preserves previously public portfolio entries by assigning
existing ready artworks with a protected derivative to **Protected Portfolio**.
It then defaults new artwork to **Private**, adds the upload categories
Character, Chibi, Concept Art, Portrait, Fanart, Environment, and Other, and
limits portfolio and Discover queries plus protected-derivative storage access
to eligible visibility. Original files remain private, and the existing
verification and commission-deliverable policies remain separate.

### Private chat attachments and protected artwork sharing

After `chat-mute-and-block.sql` and `artwork-publication.sql` and all of their
prerequisites have been applied, manually review and run
`supabase/chat-attachments-and-artwork-sharing.sql`. The chat prerequisite
includes the canonical participant columns, the hardened `send_message`
function, and the `user_blocks` table/functions from the mute-and-block
migration. Artwork sharing requires the published-artwork fields and
`artwork_protection_settings` used by the existing publication system.

This migration adds attachment references and an artwork ID to existing chat
messages, creates a private `chat-attachments` bucket, and installs
participant-scoped policies for uploading, reading sent files, and removing
orphaned uploads. It replaces the existing authenticated `send_message` RPC;
sender identity continues to come from `auth.uid()`, while conversation
membership, block state, attachment type/size/path, and artwork ownership and
publication are validated server-side. The app allows JPG, PNG, WebP, and GIF
images up to 15 MB, plus PDF, text, Office, and ZIP documents up to 20 MB.
HTML, SVG, scripts, and executable file types are not accepted. File links use
short-lived authorized downloads; uploaded content is never rendered as HTML.

The artwork selector only includes ready artwork with a protected derivative
whose current visibility is **Protected Portfolio** or **Discover**. The
message references the artwork record instead of uploading a second copy.
Recipients receive a protected preview only while the artwork remains eligible;
making it private or deleting it prevents further preview signing. The migration
does not change artwork visibility or grant access to private/original files.

The application never runs this migration automatically. Verify the listed
prerequisites in the target project's SQL Editor and apply this migration once.
Do not rerun the base schema or unrelated migrations to enable attachments.

### Correcting per-user chat deletion and canonical threads

The previously applied `supabase/chat-fresh-threads-after-deletion.sql`
migration allowed a new conversation ID when either participant had deleted
their inbox view. That behavior can create duplicate threads for one pair.
After that migration and its prerequisites, the next required step is to
review and apply
`supabase/chat-canonical-per-user-reset-correction.sql` once in the Supabase
SQL Editor. Do not rerun older migrations or the base schema.

The corrective migration chooses the original (oldest) row as the canonical
conversation for each duplicate direct-message pair. It moves existing message
rows to that conversation without changing message IDs or payloads, keeps
superseded conversation rows as aliases, and merges participant-specific
`reset_at` boundaries independently. Attachment storage object paths remain
unchanged; the migration updates the attachment read policy to resolve those
paths through their superseded conversation alias. It restores a unique
constraint for active pair threads and updates conversation resolution to
reuse the canonical ID. A new message reopens only the recipient's inbox
visibility (`hidden_at`); it does not clear that participant's `reset_at`
history boundary. The existing `deleted_at` value is retained as legacy
deletion metadata and is no longer used to create a new thread.

This forward-only correction also restores the recipient-unhide trigger and
ensures `conversation_participants` is in `supabase_realtime` with a policy
allowing users to read their own participant rows. The application does not
run this migration automatically. Review its reconciliation behavior and
apply it only after the already-applied fresh-thread migration; do not claim
the live database is corrected until it has been applied and tested.

### Persistent Discover likes and comments

After all prerequisites for `supabase/artwork-publication.sql` have been applied,
manually review and run `supabase/artwork-engagement.sql` in the Supabase SQL
Editor. Apply it after `artworks.sql`, `artist-public-portfolio.sql`, and
`artwork-publication.sql`; the publication migration itself requires the
protection, artist-verification preview, and commission-deliverable foundation
migrations described above. Neither migration is run automatically by the app.

The engagement migration adds `artwork_likes` with a unique `(artwork_id,
user_id)` primary key and `artwork_comments` with author/artwork foreign keys,
non-empty/2,000-character checks, and artwork/order indexes. RLS is enabled,
direct table privileges are revoked, and authenticated, narrowly scoped RPCs
provide counts, current-user like state, comments, idempotent like changes, and
comment creation. RPCs require `auth.uid()` and accept only ready artwork with
a protected derivative and `visibility = 'discover'`. There is no edit or
delete-comment UI/API in this phase.

Supabase-backed Discover interactions read and write those persisted records.
Mock mode keeps session-only likes/comments and labels them as demo behavior.
There is no Realtime synchronization; another client sees changes after it
fetches the artwork/engagement again. This repository change has not been
verified against a live development Supabase project, and the migration has not
been run against any database. Verify it on a dedicated development project
before deployment; do not apply it to production without review.

To notify artwork owners about new Discover likes and comments, apply
`supabase/artwork-engagement-notifications.sql` manually after `notifications.sql`
and `artwork-engagement.sql`, with the publication migration prerequisites
above installed first. It extends the existing `notifications` table and uses
database triggers on successful engagement inserts; it does not create a second
notification store or emit notifications for existing likes/comments. Existing
recipient-filtered Realtime delivery is reused. Do not run this migration
against production automatically.

Password reset has `/forgot-password` and `/reset-password` routes. The
forgot-password flow requests a Supabase Auth recovery email that redirects to
`/reset-password`; the reset page checks the recovery session and calls
`updateUser({ password })`. Configure and verify the provider's recovery
redirect allow-list for each deployed hostname. In mock mode, password-reset
behavior is demo-only and does not send an email or change a Supabase password.


## Usernames and public profiles update

Run `supabase/add-usernames.sql` once in the Supabase SQL Editor. It adds a `username` column and
backfills it from the email local-part, so `example@gmail.com` is shown as `@example` in ArtGuard.

After this update, the Messages search looks for either a display name or `@username`. Clicking a
person opens their public profile first, where the user can see the person's name, @username, role,
presence/last-seen status, bio/interests, and a **Message @username** button. Desktop Messages search
uses the same People search as mobile/tablet, so the behavior is consistent on wide web screens too.


### Important for the existing project

Because your existing `profiles` table was already created before usernames were added, run
`supabase/add-usernames.sql` once. You do not need to rerun the full `schema.sql`.

## Role-symmetric public commission posts

To enable Client- and Artist-owned public commission posts, run these forward-only SQL files
in the Supabase SQL Editor after the existing public commission-post migrations have been
applied:

1. `supabase/commission-post-role-symmetry.sql`
2. `supabase/commission-post-symmetric-selection.sql`
3. `supabase/commission-start-symmetric-public-post-payment-guard.sql`

The first migration backfills existing posts as Client-owned and existing applications as
Artist-submitted while retaining the legacy `client_id` and `artist_id` columns. It does not
delete or recreate existing post/application rows. The second adds transactional selection
for either owner role. The third preserves public-post provenance and the paid-before-start
requirement for both commission participant mappings. Do not run these migrations before
their existing commission-post, comments, notifications, commissions, and payment
dependencies are installed.

## Phase 0 profile expand/contract and transaction hardening

**None of these corrective migrations has been applied to production.** They
are not run by the application, build, Supabase CLI, or Vercel deployment.
Validate all referenced tables, columns, policies, and exact function
signatures against a disposable Supabase-compatible project before production
approval. Repository SQL files do not prove that the target database has those
objects or migration history.

### Pro entitlement write protection

`artist-verification-foundation.sql` and
`artist-commission-availability.sql` grant authenticated clients column-level
`UPDATE` access to `profiles.is_pro`. Apply
`supabase/pro-entitlement-hardening.sql` after both migrations to revoke that
table- and column-level client write access while preserving ordinary profile
edits and existing `is_pro` values. Validate it in staging before relying on `is_pro` as a
trusted entitlement:

```sql
select has_column_privilege(
  'authenticated', 'public.profiles', 'is_pro', 'UPDATE'
) as authenticated_can_update_is_pro;
```

The result must be `false`; also verify that allowed profile fields remain
editable and that entitlement changes use a trusted backend process. No live
database check or production application of this migration has been performed.

The forward-only database migration order is:

1. `supabase/profile-access-expand.sql`
2. `supabase/commission-transition-hardening.sql`
3. `supabase/phase0-permission-hardening.sql`
4. `supabase/commission-payment-simulation-lockdown.sql` — after the latest
   payment RPC definition/grants, including
   `commission-payment-cancellation-coordination.sql`, and the current
   `start_commission(uuid)` payment guard; this revokes authenticated simulated
   success and direct payment-table writes, and requires provider verification
   before paid-gated commissions can start.
5. `supabase/commission-demo-payments.sql` — after the payment lockdown and
   current payment-start guard; this adds a separately authorized,
   explicitly simulated payment path without setting `provider_verified_at`.
6. `supabase/commission-demo-payment-security-hardening.sql` — after
    `commission-demo-payments.sql` and the latest payment-start gate. It adds a
    database-owner-controlled demo switch that defaults off and hardens demo
    success, failure, refund, and commission-start checks.
7. `supabase/pro-entitlement-hardening.sql` — after both
   `artist-verification-foundation.sql` and
   `artist-commission-availability.sql`, so neither earlier grant can restore
   authenticated `is_pro` writes.
8. `supabase/profile-access-hardening.sql` — the profile **contract** stage;
   apply only after the frontend and legacy-client gate below.

Google sign-up also depends on `supabase/google-signup-role-rpc.sql`. This
separate authentication prerequisite defines the self-only
`set_my_signup_role(text)` SECURITY DEFINER RPC used to persist the selected
Artist or Client role for an incomplete Google signup without granting direct
client updates to `profiles.role`. Apply it after the core profile schema and
before deploying the Google signup flow. It does not replace
`profile-access-expand.sql`, which supplies `get_my_profile()`, and it does not
change profile SELECT privileges. The migration matrix lists it as a feature
migration rather than part of the Phase 0 corrective sequence.

### Conditional missing-RPC recovery

`supabase/google-auth-profile-rpc-recovery.sql` contains the approved
`get_my_profile()` definition followed by `set_my_signup_role(text)`. The
reported post-run diagnostic found the signup-role function but no
`get_my_profile()` in any schema. Inspection confirms the profile function is
present, executable SQL, correctly dollar-quoted, and matches
`profile-access-expand.sql`; the two definitions are in one transaction. The
reported result therefore does not identify a defect in that file. It cannot
establish whether only part of the file was selected/executed, the transaction
failed or was rolled back, a different project was queried, or the function was
removed later. The signup-role function may also have existed before that file
was run.

For the reported state, use the separate
`supabase/google-auth-get-my-profile-recovery.sql`. This file creates only
`public.get_my_profile()`, applies its minimal function permissions, and
requests a PostgREST schema reload. It does not recreate or modify
`set_my_signup_role(text)`, grant profile table SELECT, change profile RLS, or
modify profile rows. The approved response is the complete JSONB row for the
authenticated caller only, matching the existing `MyProfile`/`AuthContext`
contract; it does not accept another user's ID or replace the explicit safe
projections used for public profile reads.

**Run only the standalone file** after confirming the SQL Editor is connected
to the intended project and schema. Open that file, execute its entire contents
once, then run the read-only verification query below. Do not rerun the previous
combined recovery file. Validate in staging first and use a trusted migration
role; a new SECURITY DEFINER function is owned by the executing role, while
replacing an existing function preserves its owner. Verify the resulting
signature, return type, owner, search path, and ACL in the target database.

```sql
select
  n.nspname as schema_name,
  p.oid::regprocedure as signature,
  pg_get_function_result(p.oid) as result_type,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('get_my_profile', 'set_my_signup_role')
order by p.proname;
```

Expect two rows: `get_my_profile()` returning `jsonb` and
`set_my_signup_role(text)` returning `boolean`; both should be SECURITY
DEFINER, executable by `authenticated`, and not executable by `anon`. The
profile function should have the fixed search path
`pg_catalog, public, pg_temp`.

Do not rerun the full Expand migration after Contract, because Expand restores
table-wide authenticated profile SELECT. This standalone recovery does not
recreate `is_current_user_admin()` or validate the rest of the Phase 0 state.

The expand migration adds `get_my_profile()` and
`is_current_user_admin()` while explicitly retaining authenticated table-wide
profile SELECT and the existing public-profile row policy. This is temporary
backward compatibility for already-deployed bundles that still issue
`SELECT *`. It does not alter profile INSERT grants/policies or the Auth signup
trigger. The new frontend retrieves the signed-in user's full record through
`get_my_profile()` and uses explicit safe projections for other profiles.
Apply Expand once and in order only: rerunning it after Contract would restore
table-wide profile SELECT and reopen sensitive-column access.

The commission transition migration serializes deliverable and milestone
approvals with commission state, rejects NULL or incorrect client roles, and
locks the commission before completion checks. The closed-commission child
mutation guard takes that same lock, preventing late workflow writes from
racing a completion or cancellation. Cancellation voids pending payment
records only; a paid record is not represented as refunded. Refunds remain a
separate simulated action.

The permission migration removes inherited `PUBLIC` and `anon` execution from
the reviewed RPCs and submitted-commission Storage helper while preserving
`authenticated` and `service_role` execution. It leaves the already restricted
`start_commission` grants and the other two Storage-helper grants unchanged.
It standardizes the reviewed `SECURITY DEFINER` lookup paths, including the
profile helpers created by the expand stage.

The payment lockdown migration must follow
`commission-payment-cancellation-coordination.sql`, which also re-grants
authenticated access to the success RPC, and the current
`start_commission(uuid)` payment guard. It removes `PUBLIC`, `anon`, and
`authenticated` execution from `simulate_commission_payment_success(uuid)`,
preserves `service_role` execution, and hardens the function's search path. It
also revokes table- and column-level payment writes from client roles and adds
`provider_verified_at`. At this migration stage, a trigger blocks payment-gated
commission starts unless a matching PAID record has that marker. The later
`commission-demo-payments.sql` migration adds a separate authenticated demo
marker path without setting provider verification. No current frontend or RPC
sets `provider_verified_at`. Existing `PAID` records remain unchanged and
unverified; they cannot authorize new starts, while already-started commissions
are not changed. Neither migration adds a provider or makes any payment real.
Review payment records and active commissions using trusted evidence before
staging or production use.

The contract migration removes table-wide and sensitive-column profile reads,
then grants authenticated clients only the safe public profile columns.
`get_my_profile()` continues to return the caller's own complete profile.
Admin verification remains behind its authorization-checked RPCs, and the
protected verification-preview policy uses `is_current_user_admin()` rather
than exposing `is_admin`. The signup trigger, self-row fallback insert,
commission, chat, Marketplace, Discover, and Shield flows must be tested before
this stage.

### Required release sequence

1. Apply `profile-access-expand.sql` in the verified non-production project.
   Keep the existing authenticated `SELECT *` behavior during this stage. Also
   verify that `google-signup-role-rpc.sql` has been applied after the core
   profile schema before enabling the Google signup flow.
2. Apply `commission-transition-hardening.sql`, then
   `phase0-permission-hardening.sql`, after their exact prerequisites are
   confirmed. These do not contract profile column access.
3. Apply `commission-payment-simulation-lockdown.sql` after verifying its exact
   function signature and after all migrations that define or grant that
   function, including `commission-payment-cancellation-coordination.sql`.
   Existing frontend bundles may display
   a now-disabled simulation control until refreshed; the database denies the
   call regardless.
4. For the school-project demo flow, apply
   `commission-demo-payments.sql` after the lockdown and current payment-start
   guard. Its authenticated RPC is limited to the paying client, accepted
   commissions, and the stored agreed price. It marks the row as
   `DEMO_SIMULATION` with `demo_paid_at`; it never sets
   `provider_verified_at`. This adds no real payment provider or money movement.
5. Apply `commission-demo-payment-security-hardening.sql` after the demo
   payment migration and latest payment-start gate. The configuration table is
   off by default and has no privileges for `anon`, `authenticated`, or
   `service_role`. For staging tests only, an authorized database owner may
   enable it in the SQL editor:

   ```sql
   update public.commission_demo_payment_config
   set enabled = true, updated_at = now()
   where singleton = true;
   ```

   Set `enabled = false` again after staging tests. Do not enable this switch in
   production; leaving the default disabled blocks all simulated success,
   failure, refund, and demo-paid commission-start paths.
6. Deploy the updated frontend. A Vercel deployment does **not** invalidate
   JavaScript already loaded in open tabs.
7. Verify `get_my_profile()` and all public profile consumers, including
   onboarding, account settings, Marketplace/Discover, chat, commission
   workspaces, admin verification, and protected previews. Exercise non-payment
   commission workflows and confirm that demo-only payments remain visibly
   labeled and never claim provider verification.
8. Establish the legacy-client deprecation gate: notify users, allow active
   commission work to reach a safe saved state, and have users close/reopen or
   refresh the app while idle. Review Supabase API logs for legacy
   `profiles?select=*` requests and wait through an owner-defined observation
   period. Do not infer client refresh from Vercel deployment alone.
9. Apply `profile-access-hardening.sql` only after the owner confirms the
   legacy-client gate is satisfied. Verify profile projections, admin review,
   Storage previews, signup, and the active commission/chat workflows again.

There is no existing minimum-frontend-version or forced-refresh mechanism.
No forced reload is added here: an already-loaded legacy bundle cannot receive
new polling code, and reloading during unsaved commission work could disrupt a
user. Log monitoring alone cannot detect a dormant tab, so if the owner cannot
confirm old sessions have been drained, **do not apply the contract migration**.

### Rollback and recovery

The expand stage is additive and can normally remain installed if frontend
deployment is delayed or rolled back. Do not drop its helpers while any
frontend or policy may call them. After a migration commits, there is no
automatic rollback: prepare a reviewed forward correction and a database
backup/recovery plan before production work.

If a contract rollout causes profile failures, keep or redeploy a compatible
frontend and repair forward. Regranting table-wide SELECT may restore legacy
behavior, but it also restores access to sensitive profile columns; treat that
as an explicitly approved, temporary security exception, not the routine
rollback. Do not deploy an old bundle after contract without a separately
reviewed recovery plan.

Before any production change, validate the prerequisite feature migrations
that define the verification RPCs, commission request/review/milestone/
cancellation/completion/start RPCs, and Storage helpers. Then apply each
corrective migration separately and test signup, public profiles/discovery,
chat attachments, protected artwork access, verification administration, and
commission transitions. These files are not replacements for historical SQL,
and their presence in the repository is not proof that production has been
updated.

## Current commission payment boundary

`public.commission_payments` persists participant IDs, amount, currency,
provider/reference placeholders, and a status. The app can create records and
failure/refund actions update simulated state only. The lockdown keeps
`simulate_commission_payment_success(uuid)` unavailable to authenticated
clients and preserves its `service_role`-only permission.

The forward-only `commission-demo-payments.sql` migration adds the distinct
`simulate_commission_payment_demo_success(uuid)` RPC. It allows only the
authenticated paying Client to simulate a payment for their own accepted,
priced commission; it serializes against cancellation and is idempotent for a
completed demo payment. The row is marked `DEMO_SIMULATION` with
`demo_paid_at`, while `provider_verified_at` remains NULL. The payment-start
guard accepts either a genuine trusted provider-verification marker or this
separately authorized demo marker. It does not weaken the provider-verification
path or allow browser table writes. The artist earnings query uses
`auth.uid()`, payment RLS, and commission status to classify pending,
completed, cancelled, and refunded demo entries; refunds and cancellations
are excluded from earnings totals.

The forward-only `commission-demo-payment-security-hardening.sql` migration
adds `public.commission_demo_payment_config`, whose single switch is inserted
as `false`. Table privileges are revoked from `PUBLIC`, `anon`, `authenticated`,
and `service_role`; only an authorized database configuration process can
change it. Demo success, failure, and refund RPCs all check the switch inside
PostgreSQL. Mock failure is restricted to the paying Client's eligible,
unassociated pending record. Mock refund is restricted to the paying Client's
cancelled commission and explicitly marked demo payment, preserving the
existing full-refund behavior. Provider-associated and provider-verified
payments are rejected by both simulation mutations. The commission-start
trigger accepts a demo marker only while the switch is enabled; a valid
`provider_verified_at` payment remains eligible independently of the switch.
The demo RPCs remain `authenticated`-only, while
`simulate_commission_payment_success(uuid)` remains `service_role`-only.

The switch defaults off in every new environment. Enable it only in a
non-production staging database through the authorized database-owner SQL
process above, then disable it after testing. No browser variable, RPC, or
service-role client can enable it. Do not enable mock payment mutations in
production.

ArtGuard Hub uses an **in-app numeric Escrow ledger** for this project workflow. The stored amounts are application balance entries only, not cash, external provider-held funds, or withdrawable balances.

When a Client funds an accepted commission, the agreed amount is divided equally across its saved work stages. The final stage receives any cent-rounding remainder. Each Client-approved milestone releases its assigned amount to the Artist. If a commission is cancelled, only the still-held balance is returned; amounts already released for approved work remain released. The ledger is protected by participant-scoped RLS and server-side RPCs; browser clients cannot write allocation amounts or release states directly.

There is no external payment-provider checkout, bank settlement, wallet withdrawal, or provider webhook integration. Do not represent this in-app numeric ledger as real-money custody or an external payment service.

## Profile privacy, avatars, and DOB

The current profile editor converts selected PNG/JPEG avatars to data URLs and
writes the Base64 payload into `profiles.avatar_data_url`; the public-profile
projection includes that field. The file input's `accept` attribute is only a
browser hint, and the current editor does not enforce an upload-size limit.
Large avatar payloads can inflate profile rows and public profile responses.
Before scaling this feature, move avatars to a size-limited private/public
Storage design with server-enforced MIME/size checks; do not treat the browser
hint as validation.

`profile-private-details.sql` creates a separately restricted DOB table and an
Auth-user trigger that reads `raw_user_meta_data.date_of_birth`. The current
signup call does not send that metadata and the UI has no DOB capture, so the
file alone does not collect or backfill DOB values. Mock account types may have
an optional DOB field, but the public-user conversion strips it. Confirm the
intended collection/legal basis before enabling DOB capture.

## Frontend and Edge Function deployment checks

The frontend selects Supabase mode when both `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` are present; otherwise auth falls back to the
browser mock. Only the publishable key belongs in frontend configuration.
`vercel.json` contains the SPA history rewrite, not project/environment
associations. Vercel CLI and authorized project inspection were unavailable
during this review, and `.env.local` values were not read. Verify Vercel's
production/preview variable associations and Supabase project URL in the
provider dashboard before release.

The `google-login-existing` Edge Function is retained for legacy frontend
clients. The repository's current handler returns `{ "accepted": "true" }`
after verification and returns `{ "code": "account_not_found" }` for an
ineligible account. The deployed legacy revision and its exact response
contract have not been independently inspected; do not redeploy this endpoint
during the transition.

The new `google-login-existing-v2` endpoint shares the RS256/JWKS token
verification and existing-account checks with the legacy handler. Its
configuration intentionally sets `verify_jwt = false` because the handler
performs Google ID-token verification itself. On success it returns
`{ "accepted": "true" }`; the frontend then exchanges the same Google ID token
with Supabase Auth using `signInWithIdToken`, which creates a persistent
Supabase session. This flow does not send an email OTP.

Use this staged deployment sequence:

1. Deploy only `google-login-existing-v2`:
   `npx supabase functions deploy google-login-existing-v2 --project-ref tyqyyxhvvszpyvyaagwx --no-verify-jwt`
2. Confirm its deployed version and `verify_jwt` setting in the Supabase
   dashboard. Confirm its required server-side Supabase settings,
   `GOOGLE_CLIENT_ID`, and allowed frontend origins without exposing secret
   values.
3. Deploy the updated frontend, which invokes only `google-login-existing-v2`.
4. Perform one controlled Google login and protected-route browser refresh.
5. Keep `google-login-existing` deployed for rollback compatibility until the
   new frontend is confirmed stable. Do not remove it during this rollout.

The Google OAuth Web client ID used by `VITE_GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_ID`, and the Supabase Auth Google provider must match. Keep the
Google client secret and Supabase service-role key server-side; never put them
in frontend `VITE_*` variables. The local source and configuration do not
prove which revisions or provider settings are deployed.

## Account deactivation and deletion requests

`supabase/account-lifecycle-hardening.sql` is a forward-only migration. Run it
only in staging first, after the profile, commission, payment, artwork, chat,
notification, and artist commission service tables listed at the start of the
migration exist with RLS already enabled. It adds
server-authorized `deactivate_my_account()` and
`request_my_account_deletion()` RPCs, account-state checks for authenticated
table and ArtGuard Storage access, and a private deletion-request status table.
The RPCs derive identity from `auth.uid()`; the frontend supplies no user ID.

If authentication hydration reports `PGRST202` for
`public.is_my_account_active()`, do not bypass the check or replace it with a
profile fallback. The full lifecycle migration defines this security-definer
RPC and its `public.account_lifecycle` dependency. The narrow,
idempotent
`supabase/account-lifecycle-active-check-rpc-recovery.sql` is only for a
confirmed schema-cache/function recovery when the lifecycle table and all
account-lifecycle protections are already installed. If those protections
are absent or uncertain, validate and apply the full lifecycle migration
through the normal staged process instead. The repository cannot establish
which lifecycle function body is currently deployed; inspect migration history
and the live function definition before choosing a recovery script.

Recommended rollout:

1. Reconcile migration history and apply/test the Phase 0 Expand and corrective
   migrations in their documented order. Keep the profile Contract migration
   blocked until the legacy-client gate in the Phase 0 deployment guide is met.
2. On this existing project, confirm the commission, payment, post, Storage,
   profile, chat, notification, and `artist_commission_services` foundations
   are already installed. In particular, inspect the service table's owner
   column, RLS state, public-active SELECT policy, and owner-checked service
   RPCs. Do not rerun a foundation migration just to satisfy this preflight.
3. Confirm the latest request and selection definitions are installed:
   `commission-request-concurrency-hardening.sql`,
   `commission-post-symmetric-selection.sql`, and the reviewed payment
   cancellation/refund/lockdown definitions. Keep the service listing,
   commission RPC, and payment protections intact.
4. Run the read-only preflight below. It must show every required relation
   exists with RLS enabled and confirm the service table's existing policies.
   The lifecycle migration intentionally aborts if a required table is missing
   or RLS is off; do not "fix" a failed preflight by blindly enabling RLS.
5. Apply `supabase/account-lifecycle-hardening.sql` in staging. Its
   `is_my_account_active()` helper must not row-lock because restrictive RLS
   policies call it during read-only GET requests. For an existing database
   with the older row-locking function body, apply
   `supabase/account-lifecycle-active-check-readonly.sql` after verifying the
   live definition; do not rerun the full lifecycle migration solely for this
   correction. Then apply
   `supabase/account-lifecycle-commission-integration.sql` after both the
   lifecycle migration and the latest request/selection RPCs. It checks both
   parties on every new commission insert without replacing those RPCs. Do
   not separately apply `supabase/account-deletion-admin-review.sql` to
   Original: that standalone file is not recorded there and uses legacy Admin
   authorization. The local timestamped follow-up migration below is the
   reviewed path for first-installing the Owner-only review table and RPCs.
6. Run the post-deployment catalog checks below and the isolated integration
   tests. Then perform the controlled production SQL rollout separately from
   this repository task; deploy/update the frontend only after
   `is_my_account_active()` and its required protections are confirmed.
7. Keep profile Contract rollout separate. Do not infer that Vercel deployment
   refreshes already-open tabs, and do not apply Contract until legacy profile
   `SELECT *` clients have been retired.

The read-only relation/RLS preflight is safe to run in the SQL Editor:

```sql
with expected(rel, required) as (
  values
    ('public.profiles', true),
    ('public.conversations', true),
    ('public.conversation_participants', true),
    ('public.messages', true),
    ('public.commissions', true),
    ('public.commission_payments', true),
    ('public.commission_milestones', true),
    ('public.commission_deliverables', true),
    ('public.revision_requests', true),
    ('public.commission_progress_updates', true),
    ('public.commission_posts', true),
    ('public.commission_post_applications', true),
    ('public.artworks', true),
    ('public.notifications', true),
    ('public.artist_commission_services', true),
    ('storage.objects', true),
    ('public.artist_reviews', false),
    ('public.artwork_likes', false),
    ('public.artwork_comments', false),
    ('public.artwork_protection_settings', false),
    ('public.commission_post_comments', false),
    ('public.conversation_notification_preferences', false),
    ('public.user_blocks', false)
)
select
  expected.rel as relation,
  expected.required,
  coalesce(c.relrowsecurity, false) as rls_enabled,
  case
    when c.oid is null and expected.required then 'FAIL: missing relation'
    when c.oid is null then 'OPTIONAL: relation absent'
    when not c.relrowsecurity then 'FAIL: RLS is disabled'
    else 'PASS'
  end as result
from expected
left join pg_class as c on c.oid = to_regclass(expected.rel)
order by expected.rel;

select
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
from pg_policies
where schemaname = 'public'
  and tablename = 'artist_commission_services'
order by policyname;

select
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced
from pg_class as c
where c.oid = to_regclass('public.artist_commission_services');

select
  p.oid::regprocedure as signature,
  pg_get_userbyid(p.proowner) as function_owner,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute
from pg_proc as p
join pg_namespace as n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'create_artist_commission_service',
    'update_artist_commission_service',
    'set_artist_commission_service_active',
    'list_my_artist_commission_services',
    'list_active_artist_commission_services'
  )
order by p.oid::regprocedure::text;

select
  table_name,
  column_name,
  data_type
from information_schema.columns
where table_schema = 'public'
  and (
    (table_name = 'artist_commission_services'
      and column_name in ('artist_id', 'is_active'))
    or (table_name = 'commissions'
      and column_name in ('client_id', 'artist_id', 'status'))
    or (table_name = 'commission_post_applications'
      and column_name in ('applicant_id', 'applicant_role', 'artist_id', 'status'))
  )
order by table_name, ordinal_position;

select
  conname,
  contype,
  pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = to_regclass('public.artist_commission_services')
order by conname;
```

After applying the lifecycle migrations, this read-only verification checks
protected-table RLS, lifecycle function signatures/permissions, restrictive
active-account policies, and the write/eligibility triggers:

```sql
with protected(rel, required) as (
  values
    ('public.profiles', true),
    ('public.conversations', true),
    ('public.conversation_participants', true),
    ('public.messages', true),
    ('public.commissions', true),
    ('public.commission_payments', true),
    ('public.commission_milestones', true),
    ('public.commission_deliverables', true),
    ('public.revision_requests', true),
    ('public.commission_progress_updates', true),
    ('public.commission_posts', true),
    ('public.commission_post_applications', true),
    ('public.artworks', true),
    ('public.notifications', true),
    ('public.artist_commission_services', true),
    ('public.account_lifecycle', true),
    ('public.account_deletion_requests', true),
    ('public.account_deletion_request_reviews', true),
    ('storage.objects', true),
    ('public.artist_reviews', false),
    ('public.artwork_likes', false),
    ('public.artwork_comments', false),
    ('public.artwork_protection_settings', false),
    ('public.commission_post_comments', false),
    ('public.conversation_notification_preferences', false),
    ('public.user_blocks', false)
)
select
  protected.rel as relation,
  protected.required,
  coalesce(c.relrowsecurity, false) as rls_enabled,
  case
    when c.oid is null and protected.required then 'FAIL: missing relation'
    when c.oid is null then 'OPTIONAL: relation absent'
    when not c.relrowsecurity then 'FAIL: RLS is disabled'
    else 'PASS'
  end as result
from protected
left join pg_class as c on c.oid = to_regclass(protected.rel)
order by protected.rel;

with expected(signature) as (
  values
    ('public.ensure_account_lifecycle_row()'),
    ('public.is_my_account_active()'),
    ('public.is_my_account_writable()'),
    ('public.deactivate_my_account()'),
    ('public.request_my_account_deletion()'),
    ('public.assert_account_has_no_active_work(uuid)'),
    ('public.guard_account_write()'),
    ('public.is_account_writable(uuid)'),
    ('public.require_writable_commission_participants()'),
    ('public.is_current_user_admin()'),
    ('public.list_account_deletion_requests_for_admin()'),
    ('public.get_account_deletion_request_review(uuid)'),
    ('public.review_account_deletion_request(uuid,text,text)')
)
select
  expected.signature,
  p.oid::regprocedure as found_signature,
  pg_get_function_result(p.oid) as return_type,
  p.prosecdef as security_definer,
  p.proconfig as function_settings,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
  case when p.oid is null then 'FAIL: missing function' else 'PRESENT; review grants' end as result
from expected
left join pg_proc as p on p.oid = to_regprocedure(expected.signature)
order by expected.signature;

with expected(schema_name, table_name, policy_name) as (
  values
    ('public', 'profiles', 'artguard_active_account_access'),
    ('public', 'conversations', 'artguard_active_account_access'),
    ('public', 'conversation_participants', 'artguard_active_account_access'),
    ('public', 'messages', 'artguard_active_account_access'),
    ('public', 'commissions', 'artguard_active_account_access'),
    ('public', 'commission_payments', 'artguard_active_account_access'),
    ('public', 'commission_milestones', 'artguard_active_account_access'),
    ('public', 'commission_deliverables', 'artguard_active_account_access'),
    ('public', 'revision_requests', 'artguard_active_account_access'),
    ('public', 'commission_progress_updates', 'artguard_active_account_access'),
    ('public', 'commission_posts', 'artguard_active_account_access'),
    ('public', 'commission_post_applications', 'artguard_active_account_access'),
    ('public', 'artworks', 'artguard_active_account_access'),
    ('public', 'notifications', 'artguard_active_account_access'),
    ('public', 'artist_commission_services', 'artguard_active_account_access'),
    ('public', 'artist_reviews', 'artguard_active_account_access'),
    ('public', 'artwork_likes', 'artguard_active_account_access'),
    ('public', 'artwork_comments', 'artguard_active_account_access'),
    ('public', 'artwork_protection_settings', 'artguard_active_account_access'),
    ('public', 'commission_post_comments', 'artguard_active_account_access'),
    ('public', 'conversation_notification_preferences', 'artguard_active_account_access'),
    ('public', 'user_blocks', 'artguard_active_account_access'),
    ('storage', 'objects', 'artguard_active_account_storage_access')
)
select
  expected.schema_name,
  expected.table_name,
  expected.policy_name,
  policy.permissive,
  policy.roles,
  policy.cmd,
  policy.qual,
  policy.with_check,
  case
    when policy.policyname is null then 'FAIL: missing policy'
    when policy.permissive <> 'RESTRICTIVE' then 'FAIL: policy is permissive'
    else 'PASS'
  end as result
from expected
left join pg_policies as policy
  on policy.schemaname = expected.schema_name
  and policy.tablename = expected.table_name
  and policy.policyname = expected.policy_name
where to_regclass(format('%I.%I', expected.schema_name, expected.table_name)) is not null
order by expected.schema_name, expected.table_name;

with protected(table_name) as (
  values
    ('profiles'),
    ('conversations'),
    ('conversation_participants'),
    ('messages'),
    ('commissions'),
    ('commission_payments'),
    ('commission_milestones'),
    ('commission_deliverables'),
    ('revision_requests'),
    ('commission_progress_updates'),
    ('commission_posts'),
    ('commission_post_applications'),
    ('artworks'),
    ('notifications'),
    ('artist_commission_services'),
    ('artist_reviews'),
    ('artwork_likes'),
    ('artwork_comments'),
    ('artwork_protection_settings'),
    ('commission_post_comments'),
    ('conversation_notification_preferences'),
    ('user_blocks')
)
select
  protected.table_name,
  trigger.tgname as trigger_name,
  trigger.tgenabled as enabled_state,
  pg_get_triggerdef(trigger.oid) as definition,
  case
    when trigger.oid is null then 'FAIL: missing write guard'
    when trigger.tgenabled not in ('O', 'A') then 'FAIL: trigger disabled'
    else 'PASS'
  end as result
from protected
left join pg_class as relation
  on relation.oid = to_regclass(format('public.%I', protected.table_name))
left join pg_trigger as trigger
  on trigger.tgrelid = relation.oid
  and trigger.tgname = 'artguard_account_write_guard'
  and not trigger.tgisinternal
where relation.oid is not null
order by protected.table_name;

select
  'public.profiles' as table_name,
  trigger.tgname as trigger_name,
  trigger.tgenabled as enabled_state,
  pg_get_triggerdef(trigger.oid) as definition,
  case
    when trigger.oid is null then 'FAIL: missing lifecycle-row trigger'
    when trigger.tgenabled not in ('O', 'A') then 'FAIL: trigger disabled'
    else 'PASS'
  end as result
from pg_class as relation
left join pg_trigger as trigger
  on trigger.tgrelid = relation.oid
  and trigger.tgname = 'profiles_ensure_account_lifecycle_row'
  and not trigger.tgisinternal
where relation.oid = to_regclass('public.profiles');

select
  'public.commissions' as table_name,
  trigger.tgname as trigger_name,
  trigger.tgenabled as enabled_state,
  pg_get_triggerdef(trigger.oid) as definition,
  case
    when trigger.oid is null then 'FAIL: missing participant eligibility trigger'
    when trigger.tgenabled not in ('O', 'A') then 'FAIL: trigger disabled'
    else 'PASS'
  end as result
from pg_class as relation
left join pg_trigger as trigger
  on trigger.tgrelid = relation.oid
  and trigger.tgname = 'commissions_require_writable_participants'
  and not trigger.tgisinternal
where relation.oid = to_regclass('public.commissions');
```

These catalog checks confirm object existence and configuration, not live
authorization behavior. Verify both Artist and Client flows in staging before
production. In particular, check that deactivation marks services inactive
without deleting them, rejects while work or refund resolution is pending,
and does not permit a new request or post selection involving an account with
deactivated lifecycle state or an open deletion request.

Deactivation is reversible state, not deletion. It is rejected while the
account has an active commission, pending payment, open/selected commission
post, pending application, or a paid payment on a cancelled commission awaiting
the existing simulated refund. A successful request preserves profile,
artwork, chat, commission, and financial records, then asks Supabase Auth to
sign out all sessions. Access tokens already issued may remain valid until
expiry; the database guards are the enforcement boundary during that period.
Reactivation remains a verified support/admin operation.

The repository's refund RPC is explicitly simulated and does not contact a
payment provider or move funds. Do not present it as a real refund. Account
deactivation is blocked while such a refund is outstanding so the existing
authorized simulation can finish first. A future provider reconciliation path
must rely on a verified provider event and a trusted server-role operation;
this migration does not create or fake a provider refund.

Deletion is a private request, not an immediate hard delete. It is rejected
until the same active-work checks pass, deduplicated while open, and readable
only by the requesting account through RLS. The standalone local
`supabase/account-deletion-admin-review.sql` file is not part of Original's
recorded migration history and must not be used for this rollout. The
timestamped follow-up
`supabase/migrations/20261129000113_staff_and_account_deletion_owner_rpc_fixes.sql`
creates the private `account_deletion_request_reviews` table when absent,
validates it if already present, and installs Owner-only list/detail/review
RPCs. It requires the already deployed active platform Owner helper,
account-lifecycle guards, and active-work guard. The RPCs expose only the
requester's name, username, role, relevant business-state counts, and review
history, not messages or unrelated profile data. Review transitions are
`PENDING` → `IN_REVIEW` → `APPROVED` or `REJECTED`; final decision reasons
are required and each transition records the Owner and timestamp. The
follow-up has not been applied and must be reviewed separately.

The Admin review UI records a decision only. An approved request remains
blocked from new protected writes and awaits a separate authorized retention
process. No Auth user, profile, artwork, Storage object, commission, payment,
or chat record is deleted or marked complete by this workflow. The repository
does not establish a retention period or implement final deletion.

### Migration history reconciliation (local only; 2026-11-28)

Previously confirmed Original migration-history records and their reconciled
local filenames:

| Original recorded version | Recorded migration name | Local file |
|---|---|---|
| `20261128011113` | `20261128083209_guard_account_write_modern_jwt_claim` | `supabase/migrations/20261128011113_guard_account_write_modern_jwt_claim.sql` |
| `20261128083037` | `20261128160000_profile_cover_storage` | `supabase/migrations/20261128083037_profile_cover_storage.sql` |
| `20261128084302` | `20261128160100_profile_cover_column_update_grant` | `supabase/migrations/20261128084302_profile_cover_column_update_grant.sql` |

The first two files were renamed locally without SQL changes. The third local
file contains only the previously applied `UPDATE (cover_image_path)` grant to
`authenticated` and `NOTIFY pgrst, 'reload schema';`; it does not grant
table-wide profile updates. No remote database was accessed for this
reconciliation. The unresolved
`supabase/unapplied-migrations/20261125143117_handle_new_user_username_collision_guard.sql`
is not among the confirmed records; its deployment status is unverified. It
is quarantined outside the active migration directory, unchanged, and not
marked applied. Do not treat the three confirmed entries as proof that the
full local migration history matches Original.

### Reports & Moderation

`supabase/reports-moderation.sql` remains the standalone reference for the
authenticated report submission and Admin review workflow. Per the supplied
Original migration-history confirmation, the local migration names now match
the applied and recorded versions:

1. `supabase/migrations/20261128143712_admin_current_user_helper.sql`
2. `supabase/migrations/20261128143754_reports_moderation.sql`

Both were applied and recorded through Supabase migration application in
helper-then-Report order. The Admin helper uses the canonical database-backed
predicate from `profile-access-expand.sql`, verifies `profiles.is_admin` and
`auth.uid()`, pins owner and search path, and grants execution only to
`authenticated`. The Report migration creates the private report tables and
moderation RPCs with fixed search paths and least-privilege access.

The unresolved
`supabase/unapplied-migrations/20261125143117_handle_new_user_username_collision_guard.sql`
is quarantined outside the active migration directory. Keep it unchanged; do
not execute, rename, mark applied, or include it with the Report migrations.

The Report migration requires `public.is_current_user_admin()` and
`public.is_my_account_writable()`, the published protected-artwork schema, the
public commission-post table, and the real commission table. The supplied
Original history confirms the Admin helper and Report migrations are applied
and recorded in helper-then-Report order. The Report migration fails closed if
a helper or required base relation/column is missing, or if report tables or
RPCs already exist. Its SECURITY DEFINER functions have fixed search paths;
it revokes default function and table access before granting authenticated
RPC execution and reporter status-column reads.

The supported report targets are public profiles, published artwork, open
commission posts, and commissions in which the caller is a participant.
Reporters choose a category and may include up to 2,000 characters of details.
Self-reporting is rejected where a target has a single owner. A reporter may
have only one OPEN/IN_REVIEW report for the same target and is limited to ten
reports in a rolling 24-hour window. Reporters can read only their own status
columns; descriptions, target snapshots, and review history are available only
through Admin-authorized RPCs.

Admin transitions are `OPEN` → `IN_REVIEW` → `RESOLVED` or `DISMISSED`.
Resolution and dismissal require an explanation. Each transition records the
reviewing Admin, action, reason, and timestamp. This workflow records decisions
only: it does not hide content, suspend users, delete data, or alter commission
or payment state. Demo-mode report dialogs are previews and do not save or send
reports.

For post-deployment checks, validate anon, reporter, other authenticated user,
and Admin behavior in an isolated Supabase-compatible environment. Exercise
target visibility, duplicate/rate-limit checks, private detail and history
access, required decision reasons, and conflicting transitions. Local PGlite
coverage does not substitute for approved live verification.

### Reports migration history and verification

The following migrations are already applied and recorded in Original, as
confirmed by the supplied migration-history reconciliation. Do not reapply or
run migration-history repair for them:

1. `supabase/migrations/20261128143712_admin_current_user_helper.sql`
2. `supabase/migrations/20261128143754_reports_moderation.sql`

The username-collision migration
`supabase/unapplied-migrations/20261125143117_handle_new_user_username_collision_guard.sql`
remains unresolved and is quarantined outside this history. Do not execute it
or include it in a future migration batch without separate review.

The Report migration creates `public.content_reports`,
`public.content_report_reviews`, their indexes and RLS policies, and these
four RPCs:

- `public.submit_content_report(text, uuid, text, text)`
- `public.list_content_reports_for_admin(text, text)`
- `public.get_content_report_detail(uuid)`
- `public.review_content_report(uuid, text, text)`

The migrations are historical records here, not instructions to execute.
Verify tables, RLS, RPC signatures, owners, fixed paths, and ACLs with the
read-only checks below. Exercise authenticated reporter, unrelated reporter,
anonymous, and Admin authorization in isolated verification accounts; confirm
own-status-only visibility, duplicate-open protection, rate limiting,
commission participation validation, and review audit history.

#### Read-only verification queries

Run this read-only function query against the applied schema. It should return
five rows. Expected: owner `postgres`, `SECURITY DEFINER` true, fixed search
path, no PUBLIC/anon/service-role EXECUTE, and authenticated EXECUTE.

```sql
select
  proc.oid::regprocedure as signature,
  pg_get_userbyid(proc.proowner) as owner,
  proc.prosecdef as security_definer,
  proc.proconfig as configured_path,
  exists (
    select 1
    from aclexplode(coalesce(proc.proacl, acldefault('f', proc.proowner))) as acl
    where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
  ) as public_execute,
  has_function_privilege('anon', proc.oid, 'EXECUTE') as anon_execute,
  has_function_privilege('authenticated', proc.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('service_role', proc.oid, 'EXECUTE') as service_role_execute
from pg_proc as proc
where proc.oid in (
  to_regprocedure('public.is_current_user_admin()'),
  to_regprocedure('public.submit_content_report(text, uuid, text, text)'),
  to_regprocedure('public.list_content_reports_for_admin(text, text)'),
  to_regprocedure('public.get_content_report_detail(uuid)'),
  to_regprocedure('public.review_content_report(uuid, text, text)')
)
order by signature;
```

Verify both RLS-enabled tables, installed policies, and the exact RPC
signatures:

```sql
select relation.relname, relation.relrowsecurity
from pg_class as relation
where relation.oid in (
  'public.content_reports'::regclass,
  'public.content_report_reviews'::regclass
);

select tablename, policyname, roles, cmd, qual
from pg_policies
where schemaname = 'public'
  and tablename in ('content_reports', 'content_report_reviews')
order by tablename, policyname;

select
  to_regprocedure('public.submit_content_report(text, uuid, text, text)') is not null
    as submit_rpc_exists,
  to_regprocedure('public.list_content_reports_for_admin(text, text)') is not null
    as list_rpc_exists,
  to_regprocedure('public.get_content_report_detail(uuid)') is not null
    as detail_rpc_exists,
  to_regprocedure('public.review_content_report(uuid, text, text)') is not null
    as review_rpc_exists;
```

#### Operational notes

These applied migrations have no automatic down migration. Preserve report
and audit rows; do not drop tables or mark versions reverted without separate
approval and proof that no retained data or other callers depend on them. Do
not remove the Admin helper without checking all database callers.

Recommended rollout: validate both lifecycle migrations in a disposable
Supabase staging project, then deploy them before the frontend that uses the
request status and Admin review RPCs. Verify Artist/Client denials, own-request
RLS, direct status-write denial, review transitions and audit history, active
work checks, Storage gating, and the absence of deletion side effects. Keep
profile Contract rollout separate.

None of the lifecycle migrations has been applied to production. Before
production use, staging must verify the exact live table/RPC/policy
definitions, Admin helper ownership, Storage behavior, Auth global sign-out,
concurrent account writes versus state transitions, and every SECURITY
DEFINER read RPC that may expose private history. No live Supabase lifecycle
behavior has been verified here.

The local `npm run test:account-lifecycle` suite applies the relevant source
migrations in a disposable PGlite database with test-only Supabase roles,
`auth.uid()`, Auth users/profiles, the protected commission/payment/post
tables, the service table, and `storage.objects`. It covers active service
discovery and requests, retained-but-disabled listings, both role directions
for post selection, inactive participant rejection, existing commission
preservation, pending payment/refund gates, a trusted service-role payment
update at the write-guard boundary (not provider verification), profile
entitlement restrictions, lifecycle ACLs, `IN_REVIEW` compatibility after
rerunning the base migration, and profile backfill. This fixture is not a full
Supabase installation; PGlite does not verify actual Storage policy
integration, Auth token revocation, production RLS definitions, payment
provider behavior, or concurrent sessions.

## Founder-led platform staff authorization

For the human-controlled post-deployment checks and stop conditions, see the
[Platform Staff Manual Testing Guide](./PLATFORM-STAFF-TESTING-GUIDE.md).

The local migration
`supabase/migrations/20261128154330_platform_staff_authorization.sql` matches
the successfully applied and recorded Original migration
`20261128154330` (`platform_staff_authorization`). It follows the recorded
Admin helper and Report migrations. Do not reapply any of these migrations.
The unrelated
`supabase/unapplied-migrations/20261125143117_handle_new_user_username_collision_guard.sql`
is quarantined, unchanged, and excluded from normal migration discovery.

The staff migration's fail-closed preflight required exactly one confirmed
Auth user for `jewelherrera0217@gmail.com` and a matching profile
whose marketplace role is still `artist` and whose `is_admin` is already
`true`; the execution role must be able to assign ownership to `postgres`.
The migration also validates the profile and verification columns, Auth and
Storage helpers, notifications/artwork dependencies, and required database
roles. It runs transactionally and aborts on missing or mismatched
prerequisites.

Before any cleanup or synchronization, the migration seeded the Founder
membership and checked for every other `profiles.is_admin = true` account
that lacked active staff membership. If any existed, the transaction would
fail with the matching profile identifiers; no profile flags or persistent
membership records would be changed. Do not automatically appoint legacy
accounts. This read-only query can be used for a later review; it does not
authorize rerunning the migration:

```sql
select profile.id, auth_user.email, profile.username, profile.role
from public.profiles as profile
join auth.users as auth_user on auth_user.id = profile.id
where profile.is_admin is true
  and lower(auth_user.email) <> lower('jewelherrera0217@gmail.com')
order by profile.username, profile.id;
```

The applied migration created private `public.platform_staff_memberships` and
`public.platform_staff_audit` tables, seeds one protected Founder/Owner
membership and its bootstrap audit event, and adds Founder-only staff list,
appointment, revocation, and audit RPCs. It replaces the Admin predicate with
an active-membership check, updates the artist-verification review RPCs and
protected preview policy to use that predicate, and synchronizes the
Founder’s `profiles.is_admin` flag for legacy navigation without changing
profile identity, marketplace role, or account lifecycle state. It installs
a database trigger and restrictive RLS insert policy to prevent authenticated
self-profile creation from setting `is_admin` or an unsupported marketplace
role. Legitimate Artist/Client signup remains supported.

Protected verification previews use ephemeral Storage signed URLs with a
maximum 60-second lifetime. Each new URL request checks active Admin
membership and is additionally checked by the Storage policy. An already
issued URL remains a bearer credential until it expires; revocation does not
invalidate a previously issued URL.

After application, verify the objects and privileges with
read-only SQL such as:

```sql
select
  proc.oid::regprocedure as signature,
  pg_get_userbyid(proc.proowner) as owner,
  proc.prosecdef as security_definer,
  proc.proconfig as configured_path,
  has_function_privilege('anon', proc.oid, 'EXECUTE') as anon_execute,
  has_function_privilege('authenticated', proc.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('service_role', proc.oid, 'EXECUTE') as service_role_execute
from pg_proc as proc
where proc.oid in (
  to_regprocedure('public.is_current_user_admin()'),
  to_regprocedure('public.is_current_user_platform_owner()'),
  to_regprocedure('public.get_my_platform_staff_role()'),
  to_regprocedure('public.list_platform_staff()'),
  to_regprocedure('public.list_platform_staff_audit(uuid)'),
  to_regprocedure('public.appoint_platform_staff(text, text, text)'),
  to_regprocedure('public.revoke_platform_staff(uuid, text)')
)
order by signature;

select relation.relname, pg_get_userbyid(relation.relowner) as owner,
       relation.relrowsecurity
from pg_class as relation
where relation.oid in (
  'public.platform_staff_memberships'::regclass,
  'public.platform_staff_audit'::regclass
);

select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('platform_staff_memberships', 'platform_staff_audit')
order by tablename, policyname;
```

The expected staff RPC owner is `postgres`, the configured path is
`pg_catalog, public, auth, pg_temp`, `SECURITY DEFINER` is true, anon and
service-role EXECUTE are false, authenticated EXECUTE is true, both tables
have RLS enabled, and there are no direct API-role table grants. Check exact
function signatures and active membership after application. This migration
has no automatic rollback: do not drop the membership or audit tables or
restore boolean-only Admin authorization. Preserve the audit history and use
a separately reviewed forward correction if a post-application issue is
found.

For local history reconciliation, confirm helper `20261128143712`, Report
`20261128143754`, and staff authorization `20261128154330` appear in that
order. Do not reapply or repair them. Do not use `supabase db push`,
`--include-all`, or a bulk pending migration operation. The username-collision
migration remains quarantined and excluded.

The local follow-up
`supabase/migrations/20261129000113_staff_and_account_deletion_owner_rpc_fixes.sql`
corrects the varchar email return expressions in the staff RPCs and makes
account-deletion listing/review Founder-only. It has **not** been applied.
Review its fail-closed prerequisites and test results separately before any
deployment approval. It must follow the recorded staff migration and does not
include the quarantined username-collision migration.
