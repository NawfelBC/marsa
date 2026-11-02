# The marketing site (usemarsa.com) as static files on Static Web Apps' free plan (docs/DEPLOY.md, "The
# marketing site", B223): bots and crawlers there never wake the scaled-to-zero web app. The Deploy workflow
# renders the pages with the new web image (apps/web/scripts/export-site.ts) and uploads them. Static Web
# Apps is not offered in UAE North; the site holds no customer data. The domains are bound by hand.
resource "azurerm_static_web_app" "site" {
  count               = var.marketing_url == "" ? 0 : 1
  name                = "swa-${local.name}-site"
  resource_group_name = azurerm_resource_group.main.name
  location            = "westeurope"
  sku_tier            = "Free"
  sku_size            = "Free"
  # Published by the Deploy workflow only: no pull-request previews.
  preview_environments_enabled = false
  tags                         = local.tags
}
