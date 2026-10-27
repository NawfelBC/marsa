resource "random_password" "postgres" {
  length  = 32
  special = false
}

resource "azurerm_postgresql_flexible_server" "main" {
  name                         = "psql-${local.name}-${local.suffix}"
  location                     = azurerm_resource_group.main.location
  resource_group_name          = azurerm_resource_group.main.name
  version                      = "16"
  sku_name                     = var.postgres_sku
  storage_mb                   = var.postgres_storage_mb
  backup_retention_days        = 14
  geo_redundant_backup_enabled = false # a second region would leave the UAE
  administrator_login          = "marsa"
  administrator_password       = random_password.postgres.result
  # Private access only (network.tf): no public address, TLS required.
  public_network_access_enabled = false
  delegated_subnet_id           = azurerm_subnet.postgres.id
  private_dns_zone_id           = azurerm_private_dns_zone.postgres.id
  zone                          = "1"
  tags                          = local.tags
  depends_on                    = [azurerm_private_dns_zone_virtual_network_link.postgres]
}

# pgvector for the Knowledge Officer (D32); pg_trgm for search; pgcrypto for gen_random_uuid on older
# images. Azure refuses CREATE EXTENSION for anything not listed here.
resource "azurerm_postgresql_flexible_server_configuration" "extensions" {
  name      = "azure.extensions"
  server_id = azurerm_postgresql_flexible_server.main.id
  value     = "VECTOR,PG_TRGM,PGCRYPTO"
}

resource "azurerm_postgresql_flexible_server_database" "marsa" {
  name      = "marsa"
  server_id = azurerm_postgresql_flexible_server.main.id
  charset   = "UTF8"
  collation = "en_US.utf8"
}

# The apps connect as marsa_app (data only, made by `pnpm db:roles` in the migration job); only the
# migration job uses the administrator, so the app can never drop the audit trail's append-only rule.
resource "random_password" "app_db" {
  length  = 32
  special = false
}

locals {
  admin_database_url = "postgres://marsa:${random_password.postgres.result}@${azurerm_postgresql_flexible_server.main.fqdn}:5432/marsa?sslmode=require"
  database_url       = "postgres://marsa_app:${random_password.app_db.result}@${azurerm_postgresql_flexible_server.main.fqdn}:5432/marsa?sslmode=require"
}
