// The Outlook add-in manifest (02 §2.15): the mail read surface, a "Marsa" button that opens the task pane
// at /addin/outlook. Its URLs follow APP_URL (sideload instructions in docs/OUTLOOK_ADDIN.md). The id is
// fixed: a new id would install a second add-in.
const ADDIN_ID = '6f1d7c2e-4b8a-4f3e-9d2a-7c5b1e0a9f41';

// Office accepts only one to four numbers of up to five digits. Deployments set MARSA_VERSION to the
// image tag (a git SHA), which Outlook refuses, so anything else becomes 1.0.0.0.
export function manifestVersion(raw: string | undefined): string {
  const v = raw?.trim() ?? '';
  if (!/^\d{1,5}(\.\d{1,5}){0,3}$/.test(v)) return '1.0.0.0';
  return v.split('.').concat(['0', '0', '0']).slice(0, 4).join('.');
}

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function manifestXml(appUrl: string, version: string): string {
  const base = appUrl.replace(/\/$/, '');
  const url = (path: string) => escape(`${base}${path}`);
  const domain = escape(new URL(base).origin);
  return `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:bt="http://schemas.microsoft.com/office/officeappbasictypes/1.0"
  xmlns:mailappor="http://schemas.microsoft.com/office/mailappversionoverrides/1.0"
  xsi:type="MailApp">
  <Id>${ADDIN_ID}</Id>
  <Version>${escape(version)}</Version>
  <ProviderName>Marsa</ProviderName>
  <DefaultLocale>en-US</DefaultLocale>
  <DisplayName DefaultValue="Marsa"/>
  <Description DefaultValue="See and approve your Marsa crew's work next to the email."/>
  <IconUrl DefaultValue="${url('/brand/icon-64.png')}"/>
  <HighResolutionIconUrl DefaultValue="${url('/brand/icon-128.png')}"/>
  <SupportUrl DefaultValue="${url('/')}"/>
  <AppDomains>
    <AppDomain>${domain}</AppDomain>
  </AppDomains>
  <Hosts>
    <Host Name="Mailbox"/>
  </Hosts>
  <Requirements>
    <Sets>
      <Set Name="Mailbox" MinVersion="1.5"/>
    </Sets>
  </Requirements>
  <FormSettings>
    <Form xsi:type="ItemRead">
      <DesktopSettings>
        <SourceLocation DefaultValue="${url('/addin/outlook')}"/>
        <RequestedHeight>450</RequestedHeight>
      </DesktopSettings>
    </Form>
  </FormSettings>
  <Permissions>ReadItem</Permissions>
  <Rule xsi:type="RuleCollection" Mode="Or">
    <Rule xsi:type="ItemIs" ItemType="Message" FormType="Read"/>
  </Rule>
  <DisableEntityHighlighting>false</DisableEntityHighlighting>
  <VersionOverrides xmlns="http://schemas.microsoft.com/office/mailappversionoverrides" xsi:type="VersionOverridesV1_0">
    <Requirements>
      <bt:Sets DefaultMinVersion="1.5">
        <bt:Set Name="Mailbox"/>
      </bt:Sets>
    </Requirements>
    <Hosts>
      <Host xsi:type="MailHost">
        <DesktopFormFactor>
          <ExtensionPoint xsi:type="MessageReadCommandSurface">
            <OfficeTab id="TabDefault">
              <Group id="marsaGroup">
                <Label resid="groupLabel"/>
                <Control xsi:type="Button" id="marsaOpenPane">
                  <Label resid="buttonLabel"/>
                  <Supertip>
                    <Title resid="buttonLabel"/>
                    <Description resid="buttonTip"/>
                  </Supertip>
                  <Icon>
                    <bt:Image size="16" resid="icon16"/>
                    <bt:Image size="32" resid="icon32"/>
                    <bt:Image size="80" resid="icon80"/>
                  </Icon>
                  <Action xsi:type="ShowTaskpane">
                    <SourceLocation resid="paneUrl"/>
                  </Action>
                </Control>
              </Group>
            </OfficeTab>
          </ExtensionPoint>
        </DesktopFormFactor>
      </Host>
    </Hosts>
    <Resources>
      <bt:Images>
        <bt:Image id="icon16" DefaultValue="${url('/brand/icon-16.png')}"/>
        <bt:Image id="icon32" DefaultValue="${url('/brand/icon-32.png')}"/>
        <bt:Image id="icon80" DefaultValue="${url('/brand/icon-80.png')}"/>
      </bt:Images>
      <bt:Urls>
        <bt:Url id="paneUrl" DefaultValue="${url('/addin/outlook')}"/>
      </bt:Urls>
      <bt:ShortStrings>
        <bt:String id="groupLabel" DefaultValue="Marsa"/>
        <bt:String id="buttonLabel" DefaultValue="Marsa"/>
      </bt:ShortStrings>
      <bt:LongStrings>
        <bt:String id="buttonTip" DefaultValue="Open what your Marsa crew did with this email."/>
      </bt:LongStrings>
    </Resources>
  </VersionOverrides>
</OfficeApp>
`;
}
