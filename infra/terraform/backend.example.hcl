# Copy to backend.<environment>.hcl (not committed) after making the state storage (docs/DEPLOY.md).
resource_group_name  = "rg-marsa-tfstate"
storage_account_name = "stmarsatfstate"
container_name       = "tfstate"
key                  = "demo.tfstate"
use_azuread_auth     = true
