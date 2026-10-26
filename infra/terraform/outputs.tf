output "web_url" {
  description = "The web app's default address (bind the custom domain to it)."
  value       = "https://${azurerm_container_app.web.ingress[0].fqdn}"
}

output "registry" {
  value = azurerm_container_registry.main.login_server
}

output "resource_group" {
  value = azurerm_resource_group.main.name
}

output "migrate_job" {
  value = azurerm_container_app_job.migrate.name
}

output "key_vault" {
  value = azurerm_key_vault.main.name
}
