# Deploying Marsa

Marsa runs on Azure in UAE North (04-architecture §12). Everything is created by Terraform in
`infra/terraform`, and the images are built from `infra/docker/Dockerfile`. Nothing has been deployed
yet: the first deploy needs an Azure subscription and the steps below (listed under "Needs Nawfel" in
`docs/PROGRESS.md`).

## What gets created (per environment: `demo`, `production`)

| Resource | Purpose |
|---|---|
| Resource group `rg-marsa-<env>` | Everything below |
| Log Analytics workspace | Container logs (30 days) |
| Container registry | The `marsa-web`, `marsa-worker` and `marsa-tools` images |
| Container Apps environment | Hosts the apps |
| `ca-marsa-<env>-web` | The web app: public ingress on port 3000, 1–3 replicas, health probes `/api/health` and `/api/health/ready` |
| `ca-marsa-<env>-worker` | The job runner: no ingress, exactly one replica so scheduled jobs run |
| `caj-marsa-<env>-migrate` | A manual job that runs `pnpm db:migrate` before each deploy |
| PostgreSQL Flexible Server 16 | Burstable B1ms to start, 14-day backups, `vector` and `pgcrypto` allowed, TLS required, Azure services only |
| Storage account (ZRS) + private container `files` | Uploaded and received files, read only through the app's authenticated route |
| Key Vault | Secrets, read by the apps' managed identity |
| User-assigned identity | Pulls images (AcrPull) and reads secrets (Key Vault Secrets User) |

All data (the database, files and logs) stays in UAE North. Backups are not geo-redundant because a
second region would leave the UAE. The AI calls go to Google Gemini (`DATA_LOCATION_STATEMENT`).

## Secrets

Terraform generates and stores `AUTH-SECRET`, `ENCRYPTION-KEY`, `DATABASE-URL` and
`AZURE-STORAGE-CONNECTION-STRING`.

Every other secret is set by hand, so its value never reaches the Terraform state:

```sh
az keyvault secret set --vault-name <key_vault output> --name GEMINI-API-KEY --value '<paid-tier key>'
az keyvault secret set --vault-name <key_vault output> --name SMTP-PASSWORD --value '<ACS SMTP password>'
az keyvault secret set --vault-name <key_vault output> --name DEMO-PASSWORD --value '<demo password>'   # demo only
```

The apps read these secrets as environment variables with underscores (`GEMINI_API_KEY`, …). List every
secret an environment needs in `secret_names` in its tfvars. Before any real client data is processed,
the production environment also needs `GEMINI_PAID_TIER_CONFIRMED=true` in `plain_settings` (B42).

## First time (by hand)

1. Sign in with `az login`, then choose the subscription.
2. Make the Terraform state storage, once for all environments:
   ```sh
   az group create -n rg-marsa-tfstate -l uaenorth
   az storage account create -n stmarsatfstate -g rg-marsa-tfstate -l uaenorth --sku Standard_ZRS --min-tls-version TLS1_2
   az storage container create -n tfstate --account-name stmarsatfstate --auth-mode login
   ```
3. In `infra/terraform`, copy `backend.example.hcl` to `backend.demo.hcl` and `demo.tfvars.example` to
   `demo.tfvars`, then fill them in. Neither file is committed.
4. Apply with a first image tag. The apps cannot start until images exist, so:
   1. Apply the registry first:
      ```sh
      terraform init -backend-config=backend.demo.hcl
      terraform apply -var-file=demo.tfvars -var image_tag=bootstrap -target=azurerm_container_registry.main
      ```
   2. Build and push the images under the tag `bootstrap`, as the workflow does.
   3. Run `terraform apply -var-file=demo.tfvars -var image_tag=bootstrap`.
5. Set the hand-made secrets (see Secrets), then start the migration job:
   `az containerapp job start -n caj-marsa-demo-migrate -g rg-marsa-demo`.
6. Demo environment only: seed the demo tenant by running the tools image once with `pnpm db:seed`, as a
   job execution with the command overridden.
7. Bind the custom domain and its managed certificate to the web app (`az containerapp hostname add`
   and `bind`), and set `app_url` to it.
8. Set up GitHub for the deploy workflow:
   1. Create an Entra app registration with a federated credential for this repository's `demo` and
      `production` environments, and give it Contributor plus User Access Administrator on the subscription.
   2. Add the environment secrets `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`,
      `TF_BACKEND_HCL` (the content of `backend.<env>.hcl`) and `TF_VARS` (the content of `<env>.tfvars`).

## Every deploy

Run the **Deploy** workflow (Actions › Deploy › Run workflow) and pick the environment. It does four
things:

1. Builds the three images from the commit and pushes them tagged with its SHA.
2. Points the migration job at the new tools image and runs it. The old revision keeps serving meanwhile,
   so migrations must stay compatible with the previous release.
3. Runs `terraform apply` with the new tag. The web app and the worker roll to the new revision.
4. Waits for `/api/health/ready`.

Rollback: run the workflow from the previous commit. Migrations are forward only, so a rollback needs
the earlier code to accept the newer schema (the rule above).

## Local check of the images

Run `pnpm demo:local`. It builds the same Dockerfile and starts Postgres, Mailpit, the web app and the
worker, with the AI offline (09 §3.5). The first run writes `.demo-local.env` with secrets made on the
machine and the demo password.
