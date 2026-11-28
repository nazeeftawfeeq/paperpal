import { useState } from "react";
import axios from "axios";
import { register } from "../../lib/api";
import { Link, useNavigate } from "react-router-dom";

export default function RegisterPage() {
  const nav = useNavigate();
  const [form, set] = useState({ username: "", email: "", password: "" });
  const [err, setErr] = useState<unknown>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      await register(form);
      nav("/login");
    } catch (error: unknown) {
      const data = axios.isAxiosError(error) ? error.response?.data : undefined;
      setErr(data ?? "Registration failed");
    }
  };

  return (
    <div className="container py-5" style={{ maxWidth: 520 }}>
      <h3 className="mb-3">Create account</h3>
      {err != null && (
        <div className="alert alert-danger py-2">{JSON.stringify(err)}</div>
      )}
      <form onSubmit={submit} className="vstack gap-3">
        <input
          className="form-control"
          placeholder="Username"
          value={form.username}
          onChange={(e) => set((v) => ({ ...v, username: e.target.value }))}
        />
        <input
          className="form-control"
          placeholder="Email (optional)"
          value={form.email}
          onChange={(e) => set((v) => ({ ...v, email: e.target.value }))}
        />
        <input
          type="password"
          className="form-control"
          placeholder="Password"
          value={form.password}
          onChange={(e) => set((v) => ({ ...v, password: e.target.value }))}
        />
        <button className="btn btn-primary">Register</button>
        <div className="text-muted">
          Have an account? <Link to="/login">Sign in</Link>
        </div>
      </form>
    </div>
  );
}
