data "azurerm_client_config" "current" {}

resource "azurerm_key_vault" "main" {
  name                       = "kv-${local.name}-${local.suffix}"
  location                   = azurerm_resource_group.main.location
  resource_group_name        = azurerm_resource_group.main.name
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  purge_protection_enabled   = true
  soft_delete_retention_days = 30
  tags                       = local.tags
}

# Whoever runs Terraform writes secrets, and so do the listed officers (the person and the deploy
# workflow's identity, so an apply by either keeps both); the apps only read them.
resource "azurerm_role_assignment" "kv_admin" {
  for_each             = toset(concat([data.azurerm_client_config.current.object_id], var.key_vault_secret_officers))
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = each.value
}

resource "azurerm_role_assignment" "kv_apps" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
}

resource "random_password" "auth_secret" {
  length  = 48
  special = false
}

# Replacing this key would make every stored connection credential unreadable: never destroyed.
resource "random_bytes" "encryption_key" {
  length = 32
  lifecycle {
    prevent_destroy = true
  }
}

locals {
  # Made here; every other secret (secret_names) is set by hand and only referenced.
  generated_secrets = {
    "AUTH-SECRET"                     = random_password.auth_secret.result
    "ENCRYPTION-KEY"                  = random_bytes.encryption_key.base64
    "DATABASE-URL"                    = local.database_url
    "ADMIN-DATABASE-URL"              = local.admin_database_url
    "APP-DB-PASSWORD"                 = random_password.app_db.result
    "AZURE-STORAGE-CONNECTION-STRING" = azurerm_storage_account.files.primary_connection_string
  }
  # Key Vault names use hyphens; the apps read the env names with underscores. The administrator's
  # URL and the app role's password go to the migration job only.
  job_only_secrets = ["ADMIN-DATABASE-URL", "APP-DB-PASSWORD"]
  all_secret_names = concat(
    [for k in keys(local.generated_secrets) : k if !contains(local.job_only_secrets, k)],
    [for n in var.secret_names : replace(n, "_", "-")],
  )
}

resource "azurerm_key_vault_secret" "generated" {
  for_each     = local.generated_secrets
  name         = each.key
  value        = each.value
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [azurerm_role_assignment.kv_admin]
}
