/** A settings section's save result, shared by the server helper and the forms. */
export interface SectionState {
  error: string | null;
  done?: string;
  fieldErrors?: Record<string, string>;
  /** What was sent, so a refused form shows the person's own values again (React resets the form). */
  submitted?: Record<string, string>;
}
