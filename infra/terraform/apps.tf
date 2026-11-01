resource "azurerm_container_app_environment" "main" {
  name                       = "cae-${local.name}"
  location                   = azurerm_resource_group.main.location
  resource_group_name        = azurerm_resource_group.main.name
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id
  infrastructure_subnet_id   = azurerm_subnet.apps.id
  tags                       = local.tags
  # Serverless consumption (billed per use, scales to zero) inside a workload-profiles environment, the
  # kind Azure creates now; declared so plans show no drift.
  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
}

locals {
  image = {
    web    = "${local.image_prefix}/marsa-web:${var.image_tag}"
    worker = "${local.image_prefix}/marsa-worker:${var.image_tag}"
    tools  = "${local.image_prefix}/marsa-tools:${var.image_tag}"
  }
  plain = merge(
    {
      APP_ENV        = var.environment
      APP_URL        = var.app_url
      AUTH_URL       = var.app_url
      STORAGE_DRIVER = "azure"
      MARSA_VERSION  = var.image_tag
      LOG_LEVEL      = "info"
    },
    var.marketing_url == "" ? {} : { MARKETING_URL = var.marketing_url },
    var.plain_settings,
  )
  # Without the worker app, the web container starts the worker beside Next.js and stops it itself on
  # SIGTERM (NEXT_MANUAL_SIG_HANDLE keeps Next.js from exiting first).
  web_plain = merge(
    local.plain,
    { RUN_WORKER_IN_WEB = tostring(!var.worker_enabled) },
    var.worker_enabled ? {} : { NEXT_MANUAL_SIG_HANDLE = "true" },
  )
}

# The three apps share settings and secrets; only their command and ingress differ.
resource "azurerm_container_app" "web" {
  name                         = "ca-${local.name}-web"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.main.name
  revision_mode                = "Single"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }
  registry {
    server               = local.registry.server
    identity             = local.registry.identity
    username             = local.registry.username
    password_secret_name = local.registry.password_secret_name
  }
  dynamic "secret" {
    for_each = toset(concat(local.all_secret_names, local.registry_secret_names))
    content {
      name                = lower(secret.value)
      key_vault_secret_id = "${azurerm_key_vault.main.vault_uri}secrets/${secret.value}"
      identity            = azurerm_user_assigned_identity.apps.id
    }
  }
  ingress {
    external_enabled = true
    target_port      = 3000
    transport        = "auto"
    traffic_weight {
      latest_revision = true
      percentage      = 100
    }
  }
  template {
    min_replicas = var.web_min_replicas
    max_replicas = var.web_max_replicas
    # Scales on concurrent requests only, so the embedded worker's polling never keeps it awake.
    http_scale_rule {
      name                = "http"
      concurrent_requests = "20"
    }
    container {
      name  = "web"
      image = local.image.web
      # Enough with the worker inside too: the demo measured about 600 MiB in use, peaks near 800 MiB,
      # and under 0.3 vCPU. The demo bills for every second a replica is up, so size drives its cost.
      cpu    = 0.5
      memory = "1Gi"
      dynamic "env" {
        for_each = local.web_plain
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = toset(local.all_secret_names)
        content {
          name        = replace(env.value, "-", "_")
          secret_name = lower(env.value)
        }
      }
      liveness_probe {
        transport = "HTTP"
        port      = 3000
        path      = "/api/health"
      }
      # The defaults (3 passes, 10 s apart, 1 s each) held a ready replica back about 30 s on every cold
      # start; the first check opens the database and storage connections, so it gets 3 s.
      readiness_probe {
        transport               = "HTTP"
        port                    = 3000
        path                    = "/api/health/ready"
        interval_seconds        = 3
        timeout                 = 3
        success_count_threshold = 1
      }
    }
  }
  depends_on = [azurerm_role_assignment.acr_pull, azurerm_role_assignment.kv_apps, azurerm_key_vault_secret.generated]
}

# The worker has no ingress and always one replica, so scheduled jobs run (04-architecture §12).
# Not made when worker_enabled = false (the demo): the web container runs it instead.
resource "azurerm_container_app" "worker" {
  count                        = var.worker_enabled ? 1 : 0
  name                         = "ca-${local.name}-worker"
  container_app_environment_id = azurerm_container_app_environment.main.id
  resource_group_name          = azurerm_resource_group.main.name
  revision_mode                = "Single"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }
  registry {
    server               = local.registry.server
    identity             = local.registry.identity
    username             = local.registry.username
    password_secret_name = local.registry.password_secret_name
  }
  dynamic "secret" {
    for_each = toset(concat(local.all_secret_names, local.registry_secret_names))
    content {
      name                = lower(secret.value)
      key_vault_secret_id = "${azurerm_key_vault.main.vault_uri}secrets/${secret.value}"
      identity            = azurerm_user_assigned_identity.apps.id
    }
  }
  template {
    min_replicas = 1
    max_replicas = 1
    container {
      name   = "worker"
      image  = local.image.worker
      cpu    = 0.5
      memory = "1Gi"
      dynamic "env" {
        for_each = merge(local.plain, { WORKER_HEALTH_PORT = "3001" })
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = toset(local.all_secret_names)
        content {
          name        = replace(env.value, "-", "_")
          secret_name = lower(env.value)
        }
      }
      liveness_probe {
        transport = "HTTP"
        port      = 3001
        path      = "/health"
      }
    }
  }
  depends_on = [azurerm_role_assignment.acr_pull, azurerm_role_assignment.kv_apps, azurerm_key_vault_secret.generated]
}

# Migrations as a one-off job before each deploy (the deploy workflow starts it and waits).
resource "azurerm_container_app_job" "migrate" {
  name                         = "caj-${local.name}-migrate"
  location                     = azurerm_resource_group.main.location
  resource_group_name          = azurerm_resource_group.main.name
  container_app_environment_id = azurerm_container_app_environment.main.id
  replica_timeout_in_seconds   = 900
  replica_retry_limit          = 0
  tags                         = local.tags

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }
  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }
  registry {
    server               = local.registry.server
    identity             = local.registry.identity
    username             = local.registry.username
    password_secret_name = local.registry.password_secret_name
  }
  dynamic "secret" {
    for_each = toset(concat(local.all_secret_names, local.job_only_secrets, local.registry_secret_names))
    content {
      name                = lower(secret.value)
      key_vault_secret_id = "${azurerm_key_vault.main.vault_uri}secrets/${secret.value}"
      identity            = azurerm_user_assigned_identity.apps.id
    }
  }
  template {
    container {
      name   = "migrate"
      image  = local.image.tools
      cpu    = 0.5
      memory = "1Gi"
      # Migrations as the administrator, then the app role and its grants (idempotent).
      command = ["sh", "-c", "pnpm db:migrate && pnpm db:roles"]
      dynamic "env" {
        for_each = local.plain
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = toset([for n in local.all_secret_names : n if n != "DATABASE-URL"])
        content {
          name        = replace(env.value, "-", "_")
          secret_name = lower(env.value)
        }
      }
      env {
        name        = "DATABASE_URL"
        secret_name = "admin-database-url"
      }
      env {
        name        = "APP_DB_PASSWORD"
        secret_name = "app-db-password"
      }
    }
  }
  depends_on = [azurerm_role_assignment.acr_pull, azurerm_role_assignment.kv_apps, azurerm_key_vault_secret.generated]
}

# Demo only: creates or resets the demo tenant (`pnpm db:seed:demo`), started by hand before a meeting
# (`az containerapp job start`). The database is private, so the seed runs inside the environment, as
# the app role like the apps. The seed itself refuses APP_ENV=production.
resource "azurerm_container_app_job" "seed_demo" {
  count                        = var.environment == "demo" ? 1 : 0
  name                         = "caj-${local.name}-seed-demo"
  location                     = azurerm_resource_group.main.location
  resource_group_name          = azurerm_resource_group.main.name
  container_app_environment_id = azurerm_container_app_environment.main.id
  replica_timeout_in_seconds   = 900
  replica_retry_limit          = 0
  tags                         = local.tags

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }
  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.apps.id]
  }
  registry {
    server               = local.registry.server
    identity             = local.registry.identity
    username             = local.registry.username
    password_secret_name = local.registry.password_secret_name
  }
  dynamic "secret" {
    for_each = toset(concat(local.all_secret_names, local.registry_secret_names))
    content {
      name                = lower(secret.value)
      key_vault_secret_id = "${azurerm_key_vault.main.vault_uri}secrets/${secret.value}"
      identity            = azurerm_user_assigned_identity.apps.id
    }
  }
  template {
    container {
      name    = "seed-demo"
      image   = local.image.tools
      cpu     = 0.5
      memory  = "1Gi"
      command = ["pnpm", "db:seed:demo"]
      dynamic "env" {
        for_each = local.plain
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = toset(local.all_secret_names)
        content {
          name        = replace(env.value, "-", "_")
          secret_name = lower(env.value)
        }
      }
    }
  }
  depends_on = [azurerm_role_assignment.acr_pull, azurerm_role_assignment.kv_apps, azurerm_key_vault_secret.generated]
}
