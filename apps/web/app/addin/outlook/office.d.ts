// The small part of Office.js the task pane uses (https://learn.microsoft.com/office/dev/add-ins).

interface OfficeDialog {
  addEventHandler(type: string, handler: (arg: { message?: string; error?: number }) => void): void;
  close(): void;
}

interface OfficeAsyncResult<T> {
  status: 'succeeded' | 'failed';
  value: T;
  error?: { message: string };
}

interface OfficeNamespace {
  onReady(callback?: (info: { host: string | null }) => void): Promise<{ host: string | null }>;
  EventType: { DialogMessageReceived: string; DialogEventReceived: string };
  context: {
    mailbox?: {
      item?: {
        internetMessageId?: string;
        subject?: string;
        displayReplyForm(body: string | { htmlBody: string }): void;
      };
    };
    ui: {
      displayDialogAsync(
        url: string,
        options: { height: number; width: number; promptBeforeOpen?: boolean },
        callback: (result: OfficeAsyncResult<OfficeDialog>) => void,
      ): void;
      messageParent(message: string): void;
    };
  };
}

interface Window {
  Office?: OfficeNamespace;
}
