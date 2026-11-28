import { useState } from "react";
import axios from "axios";
import { login } from "../../lib/api";
import { Link, useNavigate } from "react-router-dom";
import { useUser } from "../../contexts/useUser";

export default function LoginPage() {
  const nav = useNavigate();
  const { refetch } = useUser();
  const [username, setU] = useState("");
  const [password, setP] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setLoading(true);
    try {
      await login(username, password);
      // Fetch user data before navigating
      await refetch();
      nav("/library");
    } catch (error: unknown) {
      const detail = axios.isAxiosError<{ detail?: string }>(error)
        ? error.response?.data?.detail
        : undefined;
      setErr(detail || "Login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container py-5" style={{ maxWidth: 480 }}>
      <h3 className="mb-3">Sign in</h3>
      {err && <div className="alert alert-danger py-2">{err}</div>}
      <form onSubmit={submit} className="vstack gap-3">
        <input
          className="form-control"
          placeholder="Username"
          value={username}
          onChange={(e) => setU(e.target.value)}
        />
        <input
          className="form-control"
          placeholder="Password"
          type="password"
          value={password}
          onChange={(e) => setP(e.target.value)}
        />
        <button className="btn btn-primary" disabled={loading}>
          {loading ? "Signing in..." : "Sign in"}
        </button>
        <div className="text-muted">
          No account? <Link to="/register">Register</Link>
        </div>
      </form>
    </div>
  );
}
