output "web_url" {
  description = "The web app's default address (bind the custom domain to it)."
  value       = "https://${azurerm_container_app.web.ingress[0].fqdn}"
}

output "web_app" {
  value = azurerm_container_app.web.name
}

output "custom_domain_verification_id" {
  description = "The value of the asuid TXT records at the DNS provider (docs/DEPLOY.md, custom domains)."
  value       = azurerm_container_app_environment.main.custom_domain_verification_id
}

output "static_ip" {
  description = "The environment's public IP: the apex A record points here."
  value       = azurerm_container_app_environment.main.static_ip_address
}

output "registry" {
  description = "Where the deploy workflow pushes the images: the ACR login server, or ghcr.io/<owner>."
  value       = local.image_prefix
}

output "use_acr" {
  value = var.use_acr
}

output "resource_group" {
  value = azurerm_resource_group.main.name
}

output "migrate_job" {
  value = azurerm_container_app_job.migrate.name
}

output "seed_job" {
  description = "Demo only: the job that creates or resets the demo tenant."
  value       = one(azurerm_container_app_job.seed_demo[*].name)
}

output "key_vault" {
  value = azurerm_key_vault.main.name
}

output "budget" {
  value = one(azurerm_consumption_budget_subscription.main[*].name)
}
