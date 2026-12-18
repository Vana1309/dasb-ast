"use client";

import { useActionState, useState } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { login } from "./actions";

export function LoginForm({ initialError }: { initialError: string }) {
  const [email, setEmail] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, submit, loading] = useActionState(login, initialError);

  return (
    <main className="min-h-screen flex items-center justify-center p-5">
      <form action={submit} className="panel w-full max-w-md p-6 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-blue-600 p-3 text-white">
            <ShieldCheck size={25} />
          </div>
          <div>
            <h1 className="font-extrabold tracking-tight">ASTA SINERGY</h1>
            <p className="text-xs text-blue-600 font-semibold">Portal Operasional</p>
          </div>
        </div>
        <div>
          <h2 className="text-xl font-bold">Masuk ke portal</h2>
          <p className="muted text-sm mt-1">
            Gunakan akun @asta-sinergy.com untuk membuka halaman sesuai peran Anda.
          </p>
        </div>
        {error && !loading && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}
        <div>
          <label htmlFor="email" className="text-sm font-semibold">
            Email perusahaan
          </label>
          <input
            id="email"
            name="email"
            className="field mt-1"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="password" className="text-sm font-semibold">
            Kata sandi
          </label>
          <div className="relative mt-1">
            <input
              id="password"
              name="password"
              className="field"
              style={{ paddingRight: 48 }}
              type={visible ? "text" : "password"}
              autoComplete="current-password"
              required
            />
            <button
              type="button"
              onClick={() => setVisible(!visible)}
              className="absolute inset-y-0 right-0 px-3 text-slate-500 hover:text-blue-700"
              aria-label={visible ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
            >
              {visible ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
        </div>
        <button disabled={loading} className="btn btn-primary w-full disabled:opacity-60">
          {loading ? "Memeriksa akses..." : "Masuk"}
        </button>
      </form>
    </main>
  );
}
