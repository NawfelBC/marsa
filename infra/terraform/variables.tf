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
  description = "Public URL of the web app, e.g. https://app.marsa.ae (the custom domain is bound by hand)."
  type        = string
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

variable "web_max_replicas" {
  type    = number
  default = 3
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
    AUTH_SECRET, ENCRYPTION_KEY, DATABASE_URL and AZURE_STORAGE_CONNECTION_STRING are made here.
  EOT
  type        = list(string)
  default     = ["GEMINI_API_KEY", "SMTP_PASSWORD"]
}
