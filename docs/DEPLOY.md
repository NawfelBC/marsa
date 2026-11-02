# Deploying Marsa

Marsa runs on Azure in UAE North (04-architecture §12). Everything is created by Terraform in
`infra/terraform`, and the images are built from `infra/docker/Dockerfile`. There are two environments,
`demo` and `production`, made from the same files. Only their variables differ.

| Address | Serves |
|---|---|
| `usemarsa.com` | The marketing site (the landing page and the legal pages), as static files |
| `www.usemarsa.com` | A permanent redirect to `usemarsa.com` |
| `app.usemarsa.com` | The app, the operator console, the Outlook add-in pages and the webhooks |

The demo is the seeded demo tenant inside the app (sign in at `app.usemarsa.com`).

**The marketing site is static files on Azure Static Web Apps' free plan (B223)**, not the web container.
Bots and crawlers hit a public site all day; on the container each one woke the scaled-to-zero app for at
least 5 minutes (about 100 cold starts a day, almost all of them `/wp-admin` probes, crawlers and link
previews on `usemarsa.com`). Every deploy renders the pages with the new web image, as the marketing host,
and uploads them (`apps/web/scripts/export-site.ts`, the last step of the Deploy workflow), so the static
copy is the same code as the app. It differs in three ways:

- links to the app (Sign in) go to `app.usemarsa.com`, and app paths typed on `usemarsa.com` redirect to
  the app host without the rest of the path (`/login`, `/app/...`; Static Web Apps cannot carry it);
- the visitor analytics go straight to PostHog EU (the static site has no `/ingest`), so ad blockers drop
  some of them;
- the HTML is the same for everyone, in the default dark theme: a small script in `<head>` applies a saved
  light choice before the first paint. The content security policy allows the inline scripts by hash.

`pnpm site:export --from http://127.0.0.1:3000 --out .site` runs the same export against any production
server whose `MARKETING_URL` is set (and `APP_URL` on another host). Static Web Apps is not offered in UAE
North; the site holds no customer data, so it runs in East Asia (West Europe was not taking new Static Web Apps customers in November 2026).

The web container still knows every host name. The proxy routes by host when `MARKETING_URL` is set
(`apps/web/lib/host-routing.ts`), which keeps a single host working (development, tests) and sends any
stray marketing request that reaches the app to the right place:

- `/app`, `/ops`, `/login`, `/invite`, `/addin`, `/api` and `/demo` on the marketing host (or on any
  unknown host) move to the app host with a 308 redirect.
- `/` on the app host opens `/app`.
- `/api/health` answers on every host.

DNS stays at Spaceship, the registrar. The Spacemail mailbox is not affected: it uses MX records only.

## What the demo costs

The `demo` environment is set to cost close to nothing on a new Azure account. This is done with
variables only (`demo.tfvars.example`); the production shape is unchanged.

| Resource | Demo | Production | Cost in the demo |
|---|---|---|---|
| Web app | `web_min_replicas = 0`, `web_max_replicas = 1`: scales to zero after about 5 quiet minutes | at least 1 replica, up to 3 | 0.5 vCPU and 1 GiB. The Container Apps free grant (180,000 vCPU-seconds and 360,000 GiB-seconds a month) covers about 4 days: crawler and test traffic every few minutes kept it awake about 15 hours a day (October 2026), about USD 25 a month after the grant. With the marketing site off the container (B223) it should be awake only while people use the app: measure again after a week |
| Worker | `worker_enabled = false`: no worker app. The web container runs it (`RUN_WORKER_IN_WEB=true`) | its own app, always 1 replica | none |
| Marketing site | Static Web Apps, Free plan | same | none |
| Registry | `use_acr = false`: images on `ghcr.io/<owner>` | Azure Container Registry Basic (about USD 5 a month) | none |
| PostgreSQL Flexible Server | B1ms, 32 GB | same to start | Free for the account's first 12 months (750 hours a month of B1ms and 32 GB), then about USD 15 a month |
| VNet, private DNS zone, Key Vault, ZRS storage, Log Analytics | same | same | Cents |

There is no Front Door, Application Gateway, private endpoint or anything else billed by the hour.

**Demo limitation: jobs run only while the web app is awake.** With the worker inside the web container,
scheduled jobs (the morning brief, mail sync, overdue scans) and queued jobs run only while a web replica
is running. A replica starts when someone opens the app and stops after about 5 quiet minutes. Before a
meeting, open the app a minute early, then reset the demo (below). The first request after a quiet spell
waits for a cold start of about 45 seconds: Azure finding a node and pulling the image (about 630 MB) take
most of it, and the app itself is ready in about a second.

**Demo limitation: imports over about 100 MB.** The web container has 1 GiB and also runs the worker. The
"Import past emails" upload holds the file about three times in memory, so a 200 MB export can restart the
container (production's web container is 1 GiB too). Until the upload streams, keep exports under 100 MB.

**A budget alert covers the whole subscription.** It is set to USD 5 a month (`budget_amount`), so costs
made outside Terraform are caught too. It emails `budget_alert_emails` when the actual cost reaches 50%,
80% and 100% of the budget, and when the forecast reaches 100%. Azure budgets only alert: they never stop
anything. Cost data can lag by up to a day.

## Secrets

Terraform generates and stores `AUTH-SECRET`, `ENCRYPTION-KEY`, `DATABASE-URL`, `ADMIN-DATABASE-URL`,
`APP-DB-PASSWORD` and `AZURE-STORAGE-CONNECTION-STRING`.

Every other secret is set by hand, so its value never reaches the Terraform state. The demo needs only:

| Key Vault name | What it is |
|---|---|
| `GEMINI-API-KEY` | The Google AI Studio key, always on a paid tier (B42, B214) |
| `DEMO-PASSWORD` | The demo users' password, at least 8 characters |
| `DEMO-LOGIN-KEY` | The key of the private demo link (at least 16 characters, e.g. `openssl rand -base64 24 \| tr '+/' '-_'`). Without it the demo sign-in button is off everywhere (B94) |
| `FORWARDING-IMAP-PASSWORD` | The password of the shared forwarding mailbox `pilot@usemarsa.com` on Spacemail (email forwarding for pilots, B102). Without it `forwarding.sync` does nothing |
| `SMTP-PASSWORD` | The password of the Spacemail mailbox `no-reply@usemarsa.com`, which sends Marsa's own emails (B190) |
| `GHCR-TOKEN` | Only with `use_acr = false`. A GitHub **classic** personal access token with the single scope `read:packages`, from the account that owns the images. The apps' registry uses it to pull images. GitHub's container registry may not accept fine-grained tokens, so use a classic one. Give it an expiry date and a calendar reminder: once it expires, a replica that scales from zero cannot start. |

```sh
az keyvault secret set --vault-name <key_vault> --name GEMINI-API-KEY --value '<key>' -o none
az keyvault secret set --vault-name <key_vault> --name DEMO-PASSWORD  --value '<password>' -o none
az keyvault secret set --vault-name <key_vault> --name DEMO-LOGIN-KEY --value '<random key>' -o none
az keyvault secret set --vault-name <key_vault> --name GHCR-TOKEN     --value '<ghp_…>' -o none
az keyvault secret set --vault-name <key_vault> --name FORWARDING-IMAP-PASSWORD --value '<Spacemail password>' -o none
```

### Email forwarding (pilots, B102)

The forwarding reader needs four variables. Three are plain settings, one is the secret above:

| Variable | Value | Where |
|---|---|---|
| `FORWARDING_IMAP_HOST` | `mail.spacemail.com` | `plain_settings` |
| `FORWARDING_IMAP_PORT` | `993` (SSL) | `plain_settings` |
| `FORWARDING_IMAP_USER` | `pilot@usemarsa.com` (the full address) | `plain_settings` |
| `FORWARDING_IMAP_PASSWORD` | the mailbox password | Key Vault `FORWARDING-IMAP-PASSWORD`, and `"FORWARDING_IMAP_PASSWORD"` in `secret_names` |

Then set `TF_VARS` again (`gh secret set TF_VARS --env demo < demo.tfvars`) and deploy. Check it on
`/ops`: the "Email forwarding" card shows the mailbox and its last read; "Check forwarded mail now" reads
it at once (the demo sleeps between visits, so the 2-minute schedule only runs while it is awake).

The apps read secrets as environment variables with underscores (`GEMINI_API_KEY`, …). List each one
in `secret_names` in the tfvars. `GHCR-TOKEN` is the exception: only the registry reads it, never the
apps.

### Marsa's own emails (B190)

Invites, password resets, the brief, reports and operator alerts go out by SMTP through Spacemail, from
the mailbox `no-reply@usemarsa.com` (Spacemail only lets a mailbox send as itself, so `SMTP_USER` and
`MAIL_FROM` use the same address). Email to customers, carriers and suppliers never uses it: that goes
through the client's own Microsoft 365 mailbox, or is sent by hand on forwarding-only tenants.

| Variable | Value | Where |
|---|---|---|
| `MAILER_DRIVER` | `smtp` | `plain_settings` |
| `SMTP_HOST` / `SMTP_PORT` | `mail.spacemail.com` / `465` (SSL) | `plain_settings` |
| `SMTP_USER` | `no-reply@usemarsa.com` | `plain_settings` |
| `MAIL_FROM` | `Marsa <no-reply@usemarsa.com>` | `plain_settings` |
| `OPERATOR_ALERT_EMAIL` | where operator alerts go | `plain_settings` |
| `DEMO_OPERATOR_EMAIL` | the operator's sign-in address (B191); the next demo reset or seed renames `nawfel@marsa.local` to it | `plain_settings` |
| `SMTP_PASSWORD` | the mailbox password | Key Vault `SMTP-PASSWORD`, and `"SMTP_PASSWORD"` in `secret_names` |

Set the Key Vault secret before deploying: the apps reference it, so the apply fails without it. The demo
tenant's users have invented addresses, so they never get an email through a real mail server; their
in-app notifications still arrive, and `/ops` gives the invite link. Add a DMARC record so Gmail and
Outlook trust the mail: at Spaceship, a `TXT` record `_dmarc` with
`v=DMARC1; p=none; rua=mailto:nawfel@usemarsa.com`.

### Microsoft 365 mail and sign-in (B50, B189)

One multi-tenant app registration in our own Entra directory serves Microsoft sign-in and every client's
mailbox connection. Nothing is published to Microsoft: each client's administrator approves the app for
their own directory from Settings › Connections. The demo's app is "Marsa" in Default Directory
(`nawfelusemarsa.onmicrosoft.com`).

```sh
az ad app create --display-name "Marsa" --sign-in-audience AzureADMultipleOrgs \
  --web-redirect-uris "$APP_URL/api/connect/microsoft/callback" "$APP_URL/api/auth/callback/microsoft-entra-id" \
  --required-resource-accesses @perms.json
```

`perms.json` asks Microsoft Graph (`00000003-0000-0000-c000-000000000000`) for the application
permissions `Mail.ReadWrite`, `Mail.Send` and `Organization.Read.All` (the connect callback reads the
client's verified domains from `/organization` with an app-only token, and gets a 403 without it), and the
delegated `openid`, `profile` and `email` for sign-in. Look the ids up with
`az ad sp show --id 00000003-0000-0000-c000-000000000000 --query "appRoles[?value=='Mail.Send']"`.

| Variable | Value | Where |
|---|---|---|
| `MS_CLIENT_ID` | the app's application (client) id | `plain_settings` |
| `MS_TENANT` | our directory's id (sign-in accepts only its users) | `plain_settings` |
| `MS_CLIENT_SECRET` | `az ad app credential reset --id <appId> --years 2` | Key Vault `MS-CLIENT-SECRET`, and `"MS_CLIENT_SECRET"` in `secret_names` |

The secret expires after two years (the demo's on 2028-10-30): make a new one before then. Store it
without a trailing newline (`--value`, not a here-string). Before real clients, verify the publisher (free,
through the Microsoft AI Cloud Partner Program with usemarsa.com verified in the directory), or each
client's consent screen shows Marsa as "unverified".

The demo tenant sends no real email: its customer email goes to the demo outbox, and its users' emails are
held (B190). The demo tenant's connections (email, WhatsApp, accounting, TMS) are the demo adapters
the seed creates. The AI is real Gemini. To run it from recordings instead, set `AI_PROVIDER = "fake"` and
`AI_OFFLINE_MODE = "true"` in `plain_settings`.

## The private demo link

The sign-in page shows **Sign in as Faisal (demo)** only when it is opened with the key, and the sign-in
action checks the key again (B94):

```
https://app.usemarsa.com/login?demo=<DEMO_LOGIN_KEY>
```

Read the key with `az keyvault secret show --vault-name <key_vault> --name DEMO-LOGIN-KEY --query value -o tsv`.
Never put the real key in this repository, an email thread or a slide; send the link to one person at a
time. To revoke every link already sent, set a new value and restart the web revision.

- Without `DEMO_LOGIN_KEY` (or without `DEMO_PASSWORD`), the demo sign-in is off. In `production` it is
  always off.
- 10 demo sign-ins per IP address an hour, and 30 openings of the page with a `?demo=` key (so the key
  cannot be guessed through the page). Each one writes `auth.demo_login` to the demo tenant's audit
  log; refusals are logged as `auth.demo_login_refused` / `auth.demo_login_limited`.
- **AI spend cap:** the demo tenant makes at most `DEMO_DAILY_AI_CALL_LIMIT` live AI calls per UTC day
  (default 200; set it in `plain_settings`, `0` turns the cap off). Past it, calls are held without
  reaching Gemini, the app shows "Demo limit reached for today", and the log has `ai.demo_limit_reached`.
  Emails and documents that arrive past the cap use up their job retries and wait ("Waiting for AI"):
  the next day, retry them from `/ops/jobs` or reset the demo. Offline mode (recordings) is never capped.

## First deployment, from a fresh Azure account

Do these steps once, in order. Commands run from the repository root unless a step says otherwise.

### 1. Azure account and tools

1. Sign up for the Azure free account and sign in: `az login`. Check the subscription with
   `az account show`.
2. Register the resource providers. Terraform does not do this (`resource_provider_registrations = "none"`),
   because the deploy workflow's identity only has rights on the resource group.
   ```sh
   for rp in Microsoft.App Microsoft.OperationalInsights Microsoft.DBforPostgreSQL Microsoft.KeyVault \
     Microsoft.Storage Microsoft.Network Microsoft.ManagedIdentity Microsoft.Consumption Microsoft.ContainerRegistry \
     Microsoft.Web; do
     az provider register -n "$rp" --wait
   done
   ```
3. Check that the region offers what the demo needs on this subscription:
   ```sh
   # B1ms Flexible Server in UAE North (lists Standard_B1ms with its zones when offered):
   az postgres flexible-server list-skus --location uaenorth -o json | grep -A3 '"Standard_B1ms"'
   # Container Apps in UAE North (prints "UAE North"):
   az provider show -n Microsoft.App \
     --query "resourceTypes[?resourceType=='managedEnvironments'].locations | [0]" -o tsv | tr '\t' '\n' | grep 'UAE North'
   ```
   If either is missing (new and free subscriptions are sometimes restricted in a region), deploy the
   demo to `westeurope` instead: set `location = "westeurope"` in `demo.tfvars`. Demo data is fake, so this
   is acceptable for the demo only. Production stays in UAE North (`DATA_LOCATION_STATEMENT`).
   B1ms in UAE North also needs zone 1 (`database.tf`), which the first command shows.

### 2. Terraform state

Create the state storage once for all environments. The storage account name must be globally unique.

```sh
az group create -n rg-marsa-tfstate -l uaenorth
az storage account create -n stmarsatfstate -g rg-marsa-tfstate -l uaenorth --sku Standard_LRS \
  --min-tls-version TLS1_2 --allow-blob-public-access false
az role assignment create --assignee "$(az ad signed-in-user show --query id -o tsv)" \
  --role "Storage Blob Data Contributor" \
  --scope "$(az storage account show -n stmarsatfstate -g rg-marsa-tfstate --query id -o tsv)"
az storage container create -n tfstate --account-name stmarsatfstate --auth-mode login   # retry after a minute if refused
```

In `infra/terraform`, copy `backend.example.hcl` to `backend.demo.hcl` and `demo.tfvars.example` to
`demo.tfvars`. Fill them in: the subscription id, `ghcr_owner`, `budget_alert_emails`, and in
`key_vault_secret_officers` your object id (`az ad signed-in-user show --query id -o tsv`) plus the deploy
identity's (step 4). Neither file is committed.

```sh
cd infra/terraform
terraform init -backend-config=backend.demo.hcl
```

### 3. Apply in three stages

The container apps cannot be created until the Key Vault secrets they reference exist and their images
can be pulled. So the first apply runs in stages.

1. **Resource group, Key Vault and its roles:**
   ```sh
   terraform apply -var-file=demo.tfvars -var image_tag=bootstrap \
     -target=azurerm_resource_group.main -target=azurerm_key_vault.main \
     -target=azurerm_role_assignment.kv_admin -target=azurerm_role_assignment.kv_apps
   terraform output key_vault
   ```
2. **Set the hand-made secrets** (see Secrets) in that vault.
3. **Everything except the apps and jobs.** This includes the database (about 10 minutes), network,
   storage, the Container Apps environment, the generated secrets and the budget. The budget is created
   here, by you, because the deploy identity can only read budgets.
   ```sh
   terraform apply -var-file=demo.tfvars -var image_tag=bootstrap \
     -target=azurerm_consumption_budget_subscription.main -target=azurerm_container_app_environment.main \
     -target=azurerm_postgresql_flexible_server_configuration.extensions \
     -target=azurerm_postgresql_flexible_server_database.marsa -target=azurerm_storage_container.files \
     -target=azurerm_key_vault_secret.generated -target=azurerm_role_assignment.kv_admin
   ```

The deploy workflow's first run (step 5) pushes the images, creates the web app and the jobs, and runs the
migrations. To do the whole thing by hand instead, push the three images under a tag (as the workflow
does), run `terraform apply -var-file=demo.tfvars -var image_tag=<tag>`, then run the migrations with
`infra/scripts/run-job.sh caj-marsa-demo-migrate rg-marsa-demo`.

### 4. GitHub deploy identity (OpenID Connect, no stored password)

The deploy workflow signs in to Azure with a federated credential. GitHub's short-lived token is
exchanged for an Azure one, so no Azure password is stored anywhere. Its rights are limited to the
environment's resource group.

```sh
app=$(az ad app create --display-name github-marsa-deploy-demo --query appId -o tsv)
az ad sp create --id "$app"
sp=$(az ad sp show --id "$app" --query id -o tsv)
az ad app federated-credential create --id "$app" --parameters '{
  "name": "github-demo-environment",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:<owner>/<repo>:environment:demo",
  "audiences": ["api://AzureADTokenExchange"]}'
rg=$(az group show -n rg-marsa-demo --query id -o tsv)
az role assignment create --assignee-object-id "$sp" --assignee-principal-type ServicePrincipal --role Contributor --scope "$rg"
az role assignment create --assignee-object-id "$sp" --assignee-principal-type ServicePrincipal \
  --role "Role Based Access Control Administrator" --scope "$rg"
az role assignment create --assignee-object-id "$sp" --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" \
  --scope "$(az storage account show -n stmarsatfstate -g rg-marsa-tfstate --query id -o tsv)"
# Read-only at the subscription, so each plan can read the budget:
az role assignment create --assignee-object-id "$sp" --assignee-principal-type ServicePrincipal \
  --role "Cost Management Reader" --scope "/subscriptions/<subscription id>"
```

GitHub may present the subject with the owner's and repository's numeric ids instead
(`repo:<owner>@<owner id>/<repo>@<repo id>:environment:demo`). The failed login prints the exact subject
(`AADSTS700213 … presented assertion subject '…'`). Add a second federated credential with that subject.

Put `$sp` in `key_vault_secret_officers` in `demo.tfvars` and re-run stage 3. The workflow then keeps
your access to the vault, and you keep its.

In GitHub, create the environment `demo` (Settings › Environments; add yourself as a required reviewer if
you like) and give it these secrets. None of them is a password:

```sh
gh api -X PUT repos/<owner>/<repo>/environments/demo
gh secret set AZURE_CLIENT_ID --env demo --body "$app"
gh secret set AZURE_TENANT_ID --env demo --body "$(az account show --query tenantId -o tsv)"
gh secret set AZURE_SUBSCRIPTION_ID --env demo --body "$(az account show --query id -o tsv)"
gh secret set TF_BACKEND_HCL --env demo < backend.demo.hcl
gh secret set TF_VARS --env demo < demo.tfvars
```

Whenever `demo.tfvars` changes, set `TF_VARS` again.

### 5. First deploy

Run **Actions › Deploy › Run workflow**, environment `demo` (`gh workflow run deploy.yml -f environment=demo`),
on main. The workflow:

1. runs the whole of CI on that commit (pushes don't run CI, B218) and stops if any job fails, unless
   `pnpm verify` already passed that commit on a laptop and tagged it `verified/<sha>` (B250); tick
   `full-ci` (`-f full-ci=true`) to run CI anyway;
2. builds the three images and pushes them to `ghcr.io/<owner>/marsa-web|worker|tools:<sha>` with the
   run's own `GITHUB_TOKEN`;
3. on the first deploy, creates the web app and the jobs with `terraform apply`, then runs the migration
   job (it migrates first on every later deploy);
4. waits until `/api/health` reports the new commit three times in a row, then for `/api/health/ready`
   (`infra/scripts/wait-for-version.sh`). Last, it renders the marketing site with the new image and uploads
it to the Static Web App (B223). If that step fails, the app is already deployed and the previous copy of
the site stays online: fix it and run the workflow again.

Then seed the demo tenant (also the reset before a meeting, see below):

```sh
infra/scripts/run-job.sh caj-marsa-demo-seed-demo rg-marsa-demo
```

Check the default address: `terraform output web_url`, then `/api/health/ready`. The app answers there
before the custom domain is bound, because the proxy treats the Container App's own address as the app
host.

### 6. Custom domains at Spaceship

`app.usemarsa.com` points at the web container, and `usemarsa.com` and `www` at the Static Web App (the
marketing site, B223). Get the values Spaceship needs:

```sh
terraform output -raw custom_domain_verification_id   # the asuid TXT value
terraform output -raw web_url                         # the app's CNAME target, without https://
terraform output -raw site_hostname                   # the marketing site's ALIAS and CNAME target
```

**Add the records first** (Spaceship › Domains › usemarsa.com › Advanced DNS). Keep the existing MX and
Spacemail records.

| Type | Host | Value |
|---|---|---|
| TXT | `asuid.app` | `<custom_domain_verification_id>` |
| CNAME | `app` | `ca-marsa-demo-web.<environment suffix>` (from `web_url`) |
| ALIAS | `@` | `<site_hostname>` (Spaceship offers ALIAS at the root, where a CNAME is not allowed) |
| CNAME | `www` | `<site_hostname>` |

Remove any parking A or CNAME records Spaceship added for `@` and `www`. Keep the TXT records on `@`
(SPF, Google Search Console).

**Bind the app** with a free managed certificate, once `dig +short CNAME app.usemarsa.com` answers:

```sh
az containerapp hostname add -n ca-marsa-demo-web -g rg-marsa-demo --hostname app.usemarsa.com
az containerapp hostname bind -n ca-marsa-demo-web -g rg-marsa-demo --environment cae-marsa-demo \
  --hostname app.usemarsa.com --validation-method CNAME
```

**Bind the marketing site.** `www` is validated by its CNAME. The apex is validated by a TXT record that
Azure makes up: add the record it shows (`az staticwebapp hostname show ... --query validationToken`) at
Spaceship, then wait for the status `Ready`:

```sh
az staticwebapp hostname set -n swa-marsa-demo-site -g rg-marsa-demo --hostname www.usemarsa.com --no-wait
az staticwebapp hostname set -n swa-marsa-demo-site -g rg-marsa-demo --hostname usemarsa.com \
  --validation-method dns-txt-token --no-wait
az staticwebapp hostname show -n swa-marsa-demo-site -g rg-marsa-demo --hostname usemarsa.com
```

Then, in the portal (Static Web App › Custom domains), set `usemarsa.com` as the default domain: requests to
`www` and to the `azurestaticapps.net` address then redirect to it.

Certificates can take up to 20 minutes. The bindings live outside Terraform. After binding, run a
`terraform plan` and check it shows no change to the web app's domains. `app_url` and `marketing_url` in
`demo.tfvars` are already the final addresses.

## Every deploy

Run the **Deploy** workflow and pick the environment. It builds and pushes the images, runs the migrations
with the new tools image while the old revision still serves (so migrations must stay compatible with the
previous release), applies Terraform with the new tag, and waits until the new commit serves and is ready
(`infra/scripts/wait-for-version.sh`). Last, it renders the marketing site with the new image and uploads
it to the Static Web App (B223). If that step fails, the app is already deployed and the previous copy of
the site stays online: fix it and run the workflow again.

Rollback: run the workflow from the previous commit. Migrations are forward only, so a rollback needs the
earlier code to accept the newer schema.

### Deploying from a laptop

When GitHub Actions can't run (for example the monthly minutes are used up), the same steps run locally,
for free:

```sh
infra/scripts/deploy-local.sh demo          # HEAD; or: infra/scripts/deploy-local.sh demo <commit>
```

It builds from a clean checkout of the commit (uncommitted edits never reach an image), so commit first.
It needs Docker (4 GB of memory or more), `az` signed in, `terraform`, `gh` with the `write:packages` scope
(`gh auth refresh -h github.com -s write:packages`), and the local `backend.demo.hcl` and `demo.tfvars`.
There is no CI gate: run `pnpm lint typecheck test` and the affected e2e specs first. On an Apple Silicon
Mac the Next.js build runs natively and only the dependency install is emulated.

A small change deploys faster than a full one:

- **Layers.** The images keep the dependencies (about 1 GB) in their own layer, installed from the
  package manifests only. While `pnpm-lock.yaml` and the `package.json` files stay the same, that layer
  is reused: nothing is reinstalled, pushed or pulled again, and only the app layer (about 450 MB) moves.
- **Build cache.** Next.js keeps its build cache in a BuildKit cache mount on the laptop, never in the
  image. `docker builder prune` clears it; the next build is then a full one.
- **Fast path.** The script compares the commit with the one the web app serves now. With no new file
  in `packages/db/migrations` it skips the migrations job. With no change under `infra/terraform` it
  skips Terraform and moves each app and job to the new images with `az containerapp update` (and
  `MARSA_VERSION`). Terraform's state then keeps the previous `image_tag` until the next full deploy, which
  sets it again; a `terraform plan` in between shows the image as a change. `DEPLOY_FULL=1` runs every
  step.

## Before a demo meeting

The morning of the meeting (about 15 minutes):

1. **Keep one replica awake for the day.** `az containerapp update -n ca-marsa-demo-web -g rg-marsa-demo
   --min-replicas 1`. A scale-to-zero cold start pulls the 1.4 GB image and can take 20 s or more, and a
   scale-down in the middle of the visit kills any scenario that is running. It costs cents for a day.
2. **Pick the anchor and reset** on `/ops/demo` › Reset and dates (or
   `infra/scripts/run-job.sh caj-marsa-demo-seed-demo rg-marsa-demo`):
   - a Tuesday, Wednesday or Thursday morning: the default;
   - an afternoon meeting: a custom reset for today at 09:46, so the queue still shows seven decisions
     (after 16:00 the daily invoice batch adds an eighth) and the greeting says "Good morning";
   - a Monday or a Friday: the default moves back to the last Tuesday to Thursday, and the date on Mission
     Control shows it. "Now, whatever the day" shows today's date but runs live only (offline replay can
     miss recordings on those days, B90). Rehearse it the evening before.
   Wait until no scenario is running before you reset: a job that is still running can write into the new
   seed. A reset keeps users signed in and keeps the Live/Offline choice.
3. **Choose Offline** on `/ops/demo` (and check the "Offline demo mode" chip in the `/ops` header) unless
   you mean to run live. Live depends on Gemini's latency on the day and on the demo's daily AI cap
   (`DEMO_DAILY_AI_CALL_LIMIT`, counted per UTC day; see the usage on `/ops`).
4. **Two browser profiles.** Faisal on the laptop in one Chrome profile, the operator (`/ops/demo`) in
   another profile or a private window. One profile holds one session; "View as" shows a banner the
   audience would see.
5. **The phone:** sign in as Faisal, and make a fresh 12-hour kiosk link for the owner's WhatsApp.
6. **Run scenario 1 once**, check that it reaches Done, clear the outbox, and reset again.
7. **Rehearse the owner's reply.** Offline, the owner's free-text answers are replayed only for the
   recorded sentences (for example "Approve the Al Majid quote"); a plain "YES" always works. "Approve
   & send" asks for a confirmation: expect the extra click.

After the meeting: `--min-replicas 0` again, and revoke the kiosk links (a reset clears the audit rows
that revoke them, so revoke after the last reset).

## Tearing the demo down

Two protections make a plain `terraform destroy` refuse or leave things behind:

- `random_bytes.encryption_key` has `prevent_destroy`, because losing it makes every stored connection
  credential unreadable. Production keeps it.
- The Key Vault has purge protection. A deleted vault keeps its name reserved for 30 days (the
  retention), and it cannot be purged early.

To remove the demo, its data included:

```sh
cd infra/terraform
# 1. Forget the key (the demo's credentials are demo adapters, nothing real is lost).
terraform state rm random_bytes.encryption_key
# 2. Delete everything else.
terraform destroy -var-file=demo.tfvars -var image_tag=unused
```

The budget sits on the subscription, outside the resource group: `terraform destroy` removes it. If you
delete the resource group by hand instead (`az group delete -n rg-marsa-demo`), also delete the budget
(`az consumption budget delete --budget-name budget-marsa-demo`) and start the next demo from a new state
key in `backend.demo.hcl`.

The vault then stays soft-deleted for 30 days under its name. A new demo gets a new random suffix, so
this never blocks a redeploy. Leave `rg-marsa-tfstate` in place (it costs cents) or delete it last.
Never remove these protections from the production configuration.

## Upgrade path: the first paying pilot

Real client data needs more than the demo shape. Either deploy the `production` environment (Terraform
refuses `production` without the worker app or with zero web replicas), or flip the demo's variables:

| Change | Why |
|---|---|
| `worker_enabled = true` | Scheduled jobs (brief, mail sync, reminders, approval expiry) must run while nobody is signed in |
| `web_min_replicas = 1` | No cold starts; webhooks (Graph, WhatsApp) answered at once |
| `use_acr = true` (optional) | Images in the same Azure tenant, pulled with the managed identity; no GitHub token to rotate |
| Gemini key on a paid tier (no switch: Marsa assumes it, B214) | The free tier may use prompts for training (B42) |
| Real connections (Microsoft 365, WhatsApp, Zoho) with their secrets in `secret_names` | The client's own systems instead of the demo adapters |
| `budget_amount` raised to the expected spend | So the alerts stay meaningful |
| `location = "uaenorth"` if the demo fell back to `westeurope` | Client data stays in the UAE |

## Local check of the images

`pnpm demo:local` builds the same Dockerfile and starts Postgres, Mailpit, the web app and the worker,
with the AI offline (09 §3.5). The build uses 2 CPUs and a 3 GB heap, which needs about 6 GB of memory
for Docker. On a smaller VM pass `--build-arg BUILD_CPUS=1 --build-arg BUILD_HEAP_MB=1536` (4 GB at
least: a 2 GB VM is killed during `next build` with exit 137).

`infra/docker/smoke-web.sh [image]` runs the web image as the demo does and checks the host routing,
`/api/health`, the worker inside the container and a clean stop on SIGTERM. The Images workflow runs it.
