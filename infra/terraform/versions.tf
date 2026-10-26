terraform {
  required_version = ">= 1.9"
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.20"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
  # State lives in an Azure storage account made once by hand (docs/DEPLOY.md, "First time"):
  #   terraform init -backend-config=backend.<environment>.hcl
  backend "azurerm" {}
}

provider "azurerm" {
  # The deploy workflow's identity only has rights on the resource group, so Terraform must not try to
  # register resource providers on the subscription; they are registered once by hand (docs/DEPLOY.md).
  resource_provider_registrations = "none"
  features {
    key_vault {
      purge_soft_delete_on_destroy = false
    }
  }
  subscription_id = var.subscription_id
}
