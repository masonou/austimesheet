"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import { signIn } from "@/app/auth-actions";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export function LoginForm({ register = false }: { register?: boolean }) {
  const [error, submit, pending] = useActionState(signIn, "");
  const [visible, setVisible] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  return (
    <form action={submit} className="login-form">
      {register && <input type="hidden" name="next" value="register" />}
      <label htmlFor="email">Work email</label>
      <Input
        id="email"
        name="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        type="email"
        autoComplete="username"
        placeholder="you@workplace.com.au"
        required
      />
      <label htmlFor="password">Password</label>
      <div className="password-field">
        <Input
          id="password"
          name="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          placeholder="Enter your password"
          required
        />
        <button
          type="button"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      <Link href="/account/forgot-password" className="forgot-password">Forgot password?</Link>
      <label className="remember-sign-in" htmlFor="remember">
        <input id="remember" name="remember" type="checkbox" />
        <span>Keep me signed in on this device</span>
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <Button disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
    </form>
  );
}
