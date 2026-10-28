'use client';

import { Button, Cluster, Dialog, FileDrop, Segmented, Switch, TabPanel, Tabs, useToast } from '@marsa/ui';
import { useEffect, useRef, useState } from 'react';

// Client-side demos for the kit page: components whose state changes on interaction.

export function SegmentedDemo({ fullWidth = false }: { fullWidth?: boolean }) {
  const [period, setPeriod] = useState('today');
  return (
    <Segmented
      label={fullWidth ? 'Report period' : 'Period'}
      fullWidth={fullWidth}
      value={period}
      onChange={setPeriod}
      options={[
        { value: 'today', label: 'Today' },
        { value: 'week', label: 'Week' },
        { value: 'month', label: 'Month' },
      ]}
    />
  );
}

export function TabsDemo() {
  const [tab, setTab] = useState('overview');
  const items = [
    { id: 'overview', label: 'Overview' },
    { id: 'rules', label: 'Rules it follows' },
    { id: 'learned', label: 'What it learned' },
    { id: 'activity', label: 'Activity' },
  ];
  return (
    <div>
      <Tabs label="Crew member sections" items={items} value={tab} onChange={setTab} idBase="kit-tabs" />
      {items.map((item) => (
        <TabPanel key={item.id} idBase="kit-tabs" id={item.id} active={tab === item.id}>
          <p className="meta" style={{ margin: 0, padding: '12px 2px 0' }}>
            {item.label} panel
          </p>
        </TabPanel>
      ))}
    </div>
  );
}

export function SwitchDemo() {
  const [on, setOn] = useState(true);
  return (
    <Cluster gap={20}>
      <Switch label="Every quote to a customer" checked={on} onChange={setOn} />
      <Switch label="Post invoices that pass every check without review" defaultChecked={false} />
      <Switch label="Active" showLabel defaultChecked />
      <Switch
        label="WhatsApp status replies without review"
        disabled
        disabledReason="Available after your go-live review with your Marsa operator"
      />
    </Cluster>
  );
}

export function DialogDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Approve below the minimum margin?"
        description="This quote is below the 10% minimum margin. A manager must approve it."
        actions={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Approve anyway
            </Button>
          </>
        }
      />
    </>
  );
}

export function ToastDemo() {
  const { toast } = useToast();
  return (
    <Cluster gap={10}>
      <Button
        onClick={() =>
          toast({ tone: 'ok', title: 'Sent 09:44', description: 'Quote sent to Hassan Al Majid.' })
        }
      >
        Success toast
      </Button>
      <Button onClick={() => toast({ tone: 'accent', title: 'Approved, sending…' })}>Progress toast</Button>
      <Button
        onClick={() =>
          toast({
            tone: 'crit',
            title: 'Something went wrong',
            description: 'Your Marsa operator has been notified.',
            traceCode: 'MR-7K2Q-9XH4',
          })
        }
      >
        Error toast
      </Button>
    </Cluster>
  );
}

export function FileDropDemo() {
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="stack" style={{ gap: 8 }}>
      <FileDrop
        label="Upload a rate sheet"
        hint="Excel or CSV, up to 25 MB"
        accept=".xlsx,.csv"
        onFiles={(files) => setMessage(`Selected ${files.map((f) => f.name).join(', ')}`)}
        onReject={setMessage}
      />
      {message ? (
        <span className="meta" role="status">
          {message}
        </span>
      ) : null}
    </div>
  );
}

/** A token's value in the theme around it, read from the live stylesheet (the kit never repeats hexes). */
export function TokenHex({ name }: { name: string }) {
  const ref = useRef<HTMLElement>(null);
  const [value, setValue] = useState('');
  useEffect(() => {
    if (!ref.current) return;
    setValue(getComputedStyle(ref.current).getPropertyValue(name).trim().toUpperCase());
  }, [name]);
  return (
    <code ref={ref} className="kit-hex">
      {value || name}
    </code>
  );
}
