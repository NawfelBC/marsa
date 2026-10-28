'use client';

import { Button, ConfirmButton, FileDrop, Input, Label, Select, Textarea } from '@marsa/ui/legacy';
import { useActionState, useState } from 'react';
import { addSourceAction, deleteSourceAction, rereadSourceAction, type KnowledgeState } from './actions';

const initial: KnowledgeState = { error: null };

const KINDS = [
  { value: 'sop', label: 'Procedure' },
  { value: 'customer_rule', label: 'Customer rule' },
  { value: 'faq', label: 'Questions and answers' },
  { value: 'other', label: 'Other' },
];

function Outcome({ state }: { state: KnowledgeState }) {
  if (state.error)
    return (
      <span className="m-field-error" role="alert">
        {state.error}
      </span>
    );
  return state.done ? (
    <span className="m-meta" role="status">
      {state.done}
    </span>
  ) : null;
}

/** "Add a source": typed or uploaded, a customer's rule tied to the customer. */
export function AddSourceForm({
  customers,
  actingAs,
}: {
  customers: Array<{ id: string; name: string }>;
  actingAs: string | null;
}) {
  const [state, action, pending] = useActionState(addSourceAction, initial);
  const [kind, setKind] = useState('sop');
  const [file, setFile] = useState<File | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  return (
    <form
      action={(fd) => {
        if (file) fd.set('file', file);
        action(fd);
      }}
      className="m-stack"
      style={{ gap: 12 }}
    >
      <div className="st-fields">
        <Label label="Title">
          <Input name="title" required maxLength={160} placeholder="Delivery order release at Jebel Ali" />
        </Label>
        <Label label="Kind">
          <Select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} options={KINDS} />
        </Label>
        {kind === 'customer_rule' ? (
          <Label label="Customer">
            <Select
              name="organizationId"
              placeholder="Choose the customer"
              options={customers.map((c) => ({ value: c.id, label: c.name }))}
            />
          </Label>
        ) : null}
      </div>
      <Label label="Text" help="Paste the procedure, or upload the file below">
        <Textarea name="text" rows={6} maxLength={400_000} />
      </Label>
      <FileDrop
        label={file ? file.name : 'Or drop a PDF, Word or text file'}
        hint="Scanned PDFs are read too. Up to 20 MB."
        accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
        maxBytes={20 * 1024 * 1024}
        onFiles={(files) => {
          setRejected(null);
          setFile(files[0] ?? null);
        }}
        onReject={setRejected}
      />
      <div className="m-cluster" style={{ gap: 10, justifyContent: 'flex-end' }}>
        {actingAs ? (
          <label className="m-cluster" style={{ gap: 6, fontSize: 12.5 }}>
            <input type="checkbox" name="operatorConfirmed" value="true" required />
            As {actingAs}
          </label>
        ) : null}
        {rejected ? (
          <span className="m-field-error" role="alert">
            {rejected}
          </span>
        ) : (
          <Outcome state={state} />
        )}
        <Button type="submit" variant="primary" loading={pending}>
          Add source
        </Button>
      </div>
    </form>
  );
}

export function SourceActions({
  sourceId,
  title,
  actingAs,
  afterRemove,
}: {
  sourceId: string;
  title: string;
  actingAs: string | null;
  /** On the source's own page: once it is removed, go to the list. */
  afterRemove?: 'list';
}) {
  const [reread, rereadRun, rereading] = useActionState(rereadSourceAction, initial);
  const [removed, removeRun, removing] = useActionState(deleteSourceAction, initial);
  return (
    // One line, like Edit / Delete in Local charges: in a squeezed table the cluster otherwise
    // wraps to its narrowest, stacking the two buttons.
    <div className="m-cluster" style={{ gap: 6, justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
      <form action={rereadRun}>
        <input type="hidden" name="sourceId" value={sourceId} />
        {actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
        <Button
          type="submit"
          size="sm"
          variant="ghost"
          loading={rereading}
          aria-label={`Read again: ${title}`}
        >
          Read again
        </Button>
      </form>
      <form action={removeRun}>
        <input type="hidden" name="sourceId" value={sourceId} />
        {afterRemove ? <input type="hidden" name="afterRemove" value={afterRemove} /> : null}
        {actingAs ? <input type="hidden" name="operatorConfirmed" value="true" /> : null}
        <ConfirmButton
          size="sm"
          variant="ghost"
          loading={removing}
          aria-label={`Remove: ${title}`}
          title={`Remove “${title}”?`}
          description="Ask Marsa stops using it. Past answers keep their text."
        >
          Remove
        </ConfirmButton>
      </form>
      <Outcome state={removed.error ? removed : reread} />
    </div>
  );
}
