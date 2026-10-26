locals {
  name = "marsa-${var.environment}"
  tags = { app = "marsa", environment = var.environment }
  # Key Vault names: letters, digits and hyphens, globally unique, at most 24 characters.
  suffix = random_string.suffix.result
}

resource "random_string" "suffix" {
  length  = 6
  upper   = false
  special = false
}

resource "azurerm_resource_group" "main" {
  name     = "rg-${local.name}"
  location = var.location
  tags     = local.tags
}

resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "PerGB2018"
  retention_in_days   = 30
  tags                = local.tags
}

# The images come from this registry or, when use_acr = false (the demo), from ghcr.io.
resource "azurerm_container_registry" "main" {
  count               = var.use_acr ? 1 : 0
  name                = "marsa${var.environment}${local.suffix}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "Basic"
  admin_enabled       = false
  tags                = local.tags
}

# One identity for the apps: pulls images, reads secrets.
resource "azurerm_user_assigned_identity" "apps" {
  name                = "id-${local.name}"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  tags                = local.tags
}

resource "azurerm_role_assignment" "acr_pull" {
  count                = var.use_acr ? 1 : 0
  scope                = azurerm_container_registry.main[0].id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_user_assigned_identity.apps.principal_id
}

locals {
  registry_server = var.use_acr ? azurerm_container_registry.main[0].login_server : "ghcr.io"
  image_prefix    = var.use_acr ? local.registry_server : "ghcr.io/${lower(var.ghcr_owner)}"
  # Every app and job uses this: the identity's AcrPull, or the GitHub token held in Key Vault.
  registry = var.use_acr ? {
    server               = local.registry_server
    identity             = azurerm_user_assigned_identity.apps.id
    username             = null
    password_secret_name = null
    } : {
    server               = local.registry_server
    identity             = null
    username             = var.ghcr_owner
    password_secret_name = "ghcr-token"
  }
  # Secrets only the registry reads (no environment variable).
  registry_secret_names = var.use_acr ? [] : ["GHCR-TOKEN"]
}

# A budget on the whole subscription, so costs made outside Terraform are caught too. It only alerts:
# Azure never stops resources when a budget is exceeded, and cost data can lag by a day.
resource "azurerm_consumption_budget_subscription" "main" {
  count           = length(var.budget_alert_emails) > 0 ? 1 : 0
  name            = "budget-${local.name}"
  subscription_id = "/subscriptions/${var.subscription_id}"
  amount          = var.budget_amount
  time_grain      = "Monthly"

  time_period {
    start_date = formatdate("YYYY-MM-01'T'00:00:00Z", timestamp())
  }

  dynamic "notification" {
    for_each = {
      actual_50      = { type = "Actual", threshold = 50 }
      actual_80      = { type = "Actual", threshold = 80 }
      actual_100     = { type = "Actual", threshold = 100 }
      forecasted_100 = { type = "Forecasted", threshold = 100 }
    }
    content {
      enabled        = true
      threshold      = notification.value.threshold
      threshold_type = notification.value.type
      operator       = "GreaterThanOrEqualTo"
      contact_emails = var.budget_alert_emails
    }
  }

  # The start date is the month of the first apply; later applies must not move it.
  lifecycle {
    ignore_changes = [time_period]
  }
}
