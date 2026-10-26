resource "random_password" "postgres" {
  length  = 32
  special = false
}

resource "azurerm_postgresql_flexible_server" "main" {
  name                          = "psql-${local.name}-${local.suffix}"
  location                      = azurerm_resource_group.main.location
  resource_group_name           = azurerm_resource_group.main.name
  version                       = "16"
  sku_name                      = var.postgres_sku
  storage_mb                    = var.postgres_storage_mb
  backup_retention_days         = 14
  geo_redundant_backup_enabled  = false # a second region would leave the UAE
  administrator_login           = "marsa"
  administrator_password        = random_password.postgres.result
  public_network_access_enabled = true
  zone                          = "1"
  tags                          = local.tags
}

# Only Azure services (the container apps' outbound addresses) reach the server; TLS is required.
resource "azurerm_postgresql_flexible_server_firewall_rule" "azure_services" {
  name             = "allow-azure-services"
  server_id        = azurerm_postgresql_flexible_server.main.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

# pgvector for the Knowledge Officer (D32); pgcrypto for gen_random_uuid on older images.
resource "azurerm_postgresql_flexible_server_configuration" "extensions" {
  name      = "azure.extensions"
  server_id = azurerm_postgresql_flexible_server.main.id
  value     = "VECTOR,PGCRYPTO"
}

resource "azurerm_postgresql_flexible_server_database" "marsa" {
  name      = "marsa"
  server_id = azurerm_postgresql_flexible_server.main.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

locals {
  database_url = "postgres://marsa:${random_password.postgres.result}@${azurerm_postgresql_flexible_server.main.fqdn}:5432/marsa?sslmode=require"
}
