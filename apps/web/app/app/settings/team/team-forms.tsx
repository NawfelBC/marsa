'use client';

import type { ClientRole, Department } from '@marsa/core/enums';
import { Button, Dialog, Input, Label, Select, useToast } from '@marsa/ui';
import { useActionState, useEffect, useState } from 'react';
import { inviteUserAction, setUserActiveAction, updateUserAction, type TeamFormState } from './actions';

const ROLE_OPTIONS = [
  { value: 'staff', label: 'Staff' },
  { value: 'manager', label: 'Manager' },
  { value: 'owner', label: 'Owner' },
];
const DEPARTMENT_OPTIONS = [
  { value: 'operations', label: 'Operations' },
  { value: 'sales', label: 'Sales' },
  { value: 'finance', label: 'Finance' },
  { value: 'management', label: 'Management' },
];

const initial: TeamFormState = { ok: false, message: null };

function useResultToast(state: TeamFormState) {
  const { toast } = useToast();
  useEffect(() => {
    if (state.message) toast({ tone: state.ok ? 'ok' : 'crit', title: state.message });
  }, [state, toast]);
}

export function InviteForm() {
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(async (previous: TeamFormState, formData: FormData) => {
    const result = await inviteUserAction(previous, formData);
    if (result.ok) setFormKey((k) => k + 1);
    return result;
  }, initial);
  useResultToast(state);
  const errors = state.fieldErrors ?? {};
  return (
    <form key={formKey} action={action} className="set-inset" aria-label="Invite someone" noValidate>
      <div className="set-inset-fields">
        <Label label="Name" error={errors.name}>
          <Input name="name" autoComplete="off" required />
        </Label>
        <Label label="Work email" error={errors.email}>
          <Input name="email" type="email" autoComplete="off" required />
        </Label>
        <Label label="Role" error={errors.role}>
          <Select name="role" options={ROLE_OPTIONS} defaultValue="staff" />
        </Label>
        <Label label="Department" error={errors.department}>
          <Select name="department" options={DEPARTMENT_OPTIONS} placeholder="None" defaultValue="" />
        </Label>
      </div>
      <div className="set-row-actions">
        <Button type="submit" variant="secondary" loading={pending}>
          Send invite
        </Button>
      </div>
    </form>
  );
}

export interface EditableMember {
  id: string;
  name: string;
  role: ClientRole;
  department: Department | null;
  approvalLimit: string;
  whatsappPhone: string | null;
}

export function EditMemberButton({ member }: { member: EditableMember }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(async (previous: TeamFormState, formData: FormData) => {
    const result = await updateUserAction(previous, formData);
    if (result.ok) setOpen(false);
    return result;
  }, initial);
  useResultToast(state);
  const errors = state.fieldErrors ?? {};
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Edit ${member.name}`}>
        Edit
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Edit ${member.name}`}
        description="Changing the role signs them out everywhere."
      >
        <form action={action} className="stack" style={{ gap: 14 }} noValidate>
          <input type="hidden" name="userId" value={member.id} />
          <Label label="Role" error={errors.role}>
            <Select name="role" options={ROLE_OPTIONS} defaultValue={member.role} />
          </Label>
          <Label label="Department" error={errors.department}>
            <Select
              name="department"
              options={DEPARTMENT_OPTIONS}
              placeholder="None"
              defaultValue={member.department ?? ''}
            />
          </Label>
          <Label
            label="Personal approval limit (AED)"
            help="Leave empty to use the role's limit from Approvals settings."
            error={errors.approvalLimit}
          >
            <Input name="approvalLimit" inputMode="decimal" defaultValue={member.approvalLimit} />
          </Label>
          <Label
            label="WhatsApp number"
            help="For the owner's brief and alerts."
            error={errors.whatsappPhone}
          >
            <Input
              name="whatsappPhone"
              type="tel"
              defaultValue={member.whatsappPhone ?? ''}
              placeholder="+971501234567"
            />
          </Label>
          <div className="dlg-actions">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={pending}>
              Save
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function ActiveToggleButton({
  userId,
  name,
  active,
}: {
  userId: string;
  name: string;
  active: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(async (previous: TeamFormState, formData: FormData) => {
    const result = await setUserActiveAction(previous, formData);
    setOpen(false);
    return result;
  }, initial);
  useResultToast(state);
  return (
    <>
      <Button size="sm" variant={active ? 'danger' : 'secondary'} onClick={() => setOpen(true)}>
        {active ? 'Deactivate' : 'Reactivate'}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={active ? `Deactivate ${name}?` : `Reactivate ${name}?`}
        description={
          active
            ? 'They are signed out everywhere and can no longer sign in. Their history stays.'
            : 'They can sign in again with their password.'
        }
        actions={
          <form action={action} className="dlg-actions">
            <input type="hidden" name="userId" value={userId} />
            <input type="hidden" name="active" value={active ? 'false' : 'true'} />
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={active ? 'danger' : 'primary'} loading={pending}>
              {active ? 'Deactivate' : 'Reactivate'}
            </Button>
          </form>
        }
      />
    </>
  );
}
