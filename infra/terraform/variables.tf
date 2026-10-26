variable "subscription_id" {
  description = "Azure subscription that pays for this environment."
  type        = string
}

variable "environment" {
  description = "demo or production (04-architecture §11): one Terraform workspace each."
  type        = string
  validation {
    condition     = contains(["demo", "production"], var.environment)
    error_message = "environment is demo or production."
  }
}

variable "location" {
  description = "Client data stays in the UAE (DATA_LOCATION_STATEMENT)."
  type        = string
  default     = "uaenorth"
}

variable "image_tag" {
  description = "The web, worker and tools images to run (the commit SHA the deploy workflow pushed)."
  type        = string
}

variable "app_url" {
  description = "Public URL of the app, e.g. https://app.usemarsa.com (the custom domain is bound by hand, docs/DEPLOY.md)."
  type        = string
}

variable "marketing_url" {
  description = "Public URL of the marketing site, e.g. https://usemarsa.com. Empty: no host-based routing (the landing page stays at / on the app's host)."
  type        = string
  default     = ""
}

variable "postgres_sku" {
  description = "Burstable to start (04-architecture §12)."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "postgres_storage_mb" {
  type    = number
  default = 32768
}

variable "web_min_replicas" {
  description = "0 lets the web app scale to zero when nobody uses it (demo only: the first request after a quiet spell waits for a cold start)."
  type        = number
  default     = 1
  validation {
    condition     = var.environment != "production" || var.web_min_replicas >= 1
    error_message = "production keeps at least one web replica."
  }
}

variable "web_max_replicas" {
  type    = number
  default = 3
}

variable "worker_enabled" {
  description = <<-EOT
    true: a separate worker app, always one replica, so scheduled jobs run around the clock.
    false (demo only): no worker app; the web container runs the worker beside Next.js (RUN_WORKER_IN_WEB),
    so jobs and schedules run only while the web app is awake.
  EOT
  type        = bool
  default     = true
  validation {
    condition     = var.environment != "production" || var.worker_enabled
    error_message = "production keeps the separate worker app (scheduled jobs must run while nobody is signed in)."
  }
}

variable "use_acr" {
  description = "true: an Azure Container Registry (Basic, about USD 5 a month). false: pull from ghcr.io/<ghcr_owner> with the GHCR-TOKEN secret."
  type        = bool
  default     = true
}

variable "ghcr_owner" {
  description = "GitHub user or organization owning the ghcr.io images, used when use_acr = false."
  type        = string
  default     = ""
  validation {
    condition     = var.use_acr || length(var.ghcr_owner) > 0
    error_message = "ghcr_owner is required when use_acr = false."
  }
}

variable "budget_amount" {
  description = "Monthly cost budget for the whole subscription, in the billing currency (USD on a new account)."
  type        = number
  default     = 5
}

variable "budget_alert_emails" {
  description = "Who gets the budget alerts. Empty: no budget is made."
  type        = list(string)
  default     = []
}

variable "plain_settings" {
  description = "Non-secret app settings (AI models, SMTP host, operator alert address, …)."
  type        = map(string)
  default     = {}
}

variable "secret_names" {
  description = <<-EOT
    Secrets the apps read, stored in Key Vault under these names (values set outside Terraform, with
    `az keyvault secret set`, so they never reach the state): GEMINI_API_KEY, SMTP_PASSWORD, MS_CLIENT_SECRET, …
    GHCR-TOKEN (use_acr = false) is set by hand too, but only the registry reads it, never the apps.
    AUTH_SECRET, ENCRYPTION_KEY, DATABASE_URL and AZURE_STORAGE_CONNECTION_STRING are made here.
  EOT
  type        = list(string)
  default     = ["GEMINI_API_KEY", "SMTP_PASSWORD"]
}

variable "key_vault_secret_officers" {
  description = "Object ids that may write Key Vault secrets besides whoever runs Terraform: the person who sets the hand-made secrets and the deploy workflow's identity."
  type        = list(string)
  default     = []
}
