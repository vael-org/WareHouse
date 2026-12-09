import { useCallback, useEffect, useState, type FormEvent } from "react";
import { KeyRound, Plus } from "lucide-react";
import { api, errorMessage } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime } from "../../lib/format";
import { Badge, Button, Card, ErrorBanner, Field, Input, Modal, PageHeader, Select } from "../../components/ui";
import type { ManagedUser, Role } from "../../types";

export default function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<ManagedUser | null>(null);

  const load = useCallback(() => {
    api<{ users: ManagedUser[] }>("/admin/users").then((r) => setUsers(r.users)).catch((e) => setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);

  const patch = async (u: ManagedUser, body: Partial<{ isActive: boolean; role: Role }>) => {
    try {
      await api(`/admin/users/${u.id}`, { method: "PATCH", body });
      load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div>
      <PageHeader title="Staff accounts" subtitle="Shopkeepers can only use the POS and never see cost prices" actions={<Button onClick={() => setCreating(true)}><Plus size={16} /> Add staff</Button>} />
      <ErrorBanner message={error} />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Email</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Created</th><th className="px-4 py-3 text-right">Actions</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => {
              const self = u.id === me?.id;
              return (
                <tr key={u.id} className={u.isActive ? "" : "text-slate-400"}>
                  <td className="px-4 py-3 font-medium">{u.name} {self && <span className="text-xs text-slate-400">(you)</span>}</td>
                  <td className="px-4 py-3">{u.email}</td>
                  <td className="px-4 py-3">
                    <Select className="w-36 py-1" value={u.role} disabled={self} onChange={(e) => patch(u, { role: e.target.value as Role })} aria-label={`Role for ${u.name}`}>
                      <option value="SHOPKEEPER">Shopkeeper</option>
                      <option value="ADMIN">Admin</option>
                    </Select>
                  </td>
                  <td className="px-4 py-3">{u.isActive ? <Badge tone="green">Active</Badge> : <Badge>Disabled</Badge>}</td>
                  <td className="px-4 py-3 text-slate-500">{dateTime(u.createdAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" onClick={() => setResetting(u)}><KeyRound size={14} /> Reset password</Button>
                      {!self && (
                        <Button variant={u.isActive ? "secondary" : "primary"} onClick={() => patch(u, { isActive: !u.isActive })}>
                          {u.isActive ? "Disable" : "Enable"}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      {creating && <CreateUserModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); load(); }} />}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
    </div>
  );
}

function CreateUserModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: "", email: "", password: "", role: "SHOPKEEPER" as Role });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/admin/users", { method: "POST", body: f });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open title="Add staff account" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <ErrorBanner message={error} />
        <Field label="Full name"><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><Input required type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Temporary password" hint="At least 8 characters"><Input required minLength={8} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Field label="Role">
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            <option value="SHOPKEEPER">Shopkeeper - POS only, no cost prices</option>
            <option value="ADMIN">Admin - full access</option>
          </Select>
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy}>Create account</Button>
        </div>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: ManagedUser; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api(`/admin/users/${user.id}`, { method: "PATCH", body: { password } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  return (
    <Modal open title={`Reset password · ${user.name}`} onClose={onClose}>
      {done ? (
        <div className="space-y-4"><p className="text-sm text-emerald-700">Password updated.</p><div className="flex justify-end"><Button onClick={onClose}>Done</Button></div></div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorBanner message={error} />
          <Field label="New password" hint="At least 8 characters"><Input required minLength={8} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit">Update password</Button></div>
        </form>
      )}
    </Modal>
  );
}
