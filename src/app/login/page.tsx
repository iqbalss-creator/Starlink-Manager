"use client";

import React, { useState, useEffect } from "react";
import { login } from "./actions";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Loader2, Lock, User, AlertCircle } from "lucide-react";

export default function LoginPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const [appName, setAppName] = useState("Allstar Manager");
  const [appLogo, setAppLogo] = useState("");
  const [usernameVal, setUsernameVal] = useState("");
  const [passwordVal, setPasswordVal] = useState("");

  const executeLogin = async (user: string, pass: string) => {
    setIsLoading(true);
    setError("");
    try {
      // 1. Coba REST API route terlebih dahulu (tidak terpengaruh restart/build hash Server Action)
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: user, password: pass }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || data.error) {
        // Fallback ke Server Action jika API menghasilkan error
        const formData = new FormData();
        formData.append("username", user);
        formData.append("password", pass);
        const actionRes = await login(formData);
        if (actionRes?.error) {
          setError(actionRes.error);
          setIsLoading(false);
          return;
        }
      }

      // Hard redirect ke dashboard untuk membersihkan router cache dan memastikan cookie sesi terbaca
      window.location.href = "/dashboard";
    } catch (e: any) {
      console.warn("API login error, mencoba fallback Server Action:", e);
      try {
        const formData = new FormData();
        formData.append("username", user);
        formData.append("password", pass);
        const actionRes = await login(formData);
        if (actionRes?.error) {
          setError(actionRes.error);
          setIsLoading(false);
          return;
        }
        window.location.href = "/dashboard";
      } catch (err: any) {
        setError("Error login: " + (err.message || String(err)));
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    // 1. Ambil pengaturan aplikasi dari localStorage
    try {
      const stored = localStorage.getItem("starlink_app_settings");
      if (stored) {
        const settings = JSON.parse(stored);
        if (settings.appName) setAppName(settings.appName);
        if (settings.appLogo) setAppLogo(settings.appLogo);
      }
    } catch {}

    // 2. Deteksi parameter URL jika user sebelumnya ter-submit GET
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const u = url.searchParams.get("username");
      const p = url.searchParams.get("password");
      const err = url.searchParams.get("error");

      if (err) {
        setError(decodeURIComponent(err));
      }

      if (u || p) {
        // Bersihkan username & password dari URL address bar seketika agar aman
        window.history.replaceState({}, document.title, window.location.pathname);
        if (u) setUsernameVal(u);
        if (p) setPasswordVal(p);
        if (u && p) {
          // Otomatis langsung login
          executeLogin(u, p);
        }
      }
    }
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const u = String(formData.get("username") || usernameVal).trim();
    const p = String(formData.get("password") || passwordVal).trim();
    await executeLogin(u, p);
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center items-center p-4 relative overflow-hidden">
      {/* Full Page Loader Overlay */}
      {isLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/50 dark:bg-black/50 backdrop-blur-sm">
          <div className="flex flex-col items-center p-6 bg-white dark:bg-slate-900 rounded-2xl shadow-xl">
            <Loader2 className="w-10 h-10 animate-spin text-[#00A76F] mb-4" />
            <p className="font-medium text-slate-900 dark:text-white">Sedang masuk...</p>
            <p className="text-sm text-slate-500 mt-1">Mohon tunggu sebentar</p>
          </div>
        </div>
      )}

      {/* Background Ornaments */}
      {appLogo && (
        <div 
          className="absolute inset-0 z-0 opacity-[0.03] dark:opacity-[0.05] pointer-events-none"
          style={{
            backgroundImage: `url(${appLogo})`,
            backgroundSize: 'contain',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            transform: 'scale(1.5)'
          }}
        />
      )}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] rounded-full bg-[#00A76F]/20 blur-[100px] pointer-events-none z-0" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] rounded-full bg-blue-500/20 blur-[100px] pointer-events-none z-0" />

      <div className="mb-8 text-center relative z-10 flex flex-col items-center">
        {appLogo ? (
          <img src={appLogo} alt="Logo" className="h-28 md:h-32 mb-6 object-contain drop-shadow-2xl" />
        ) : (
          <img src="/icon.png" alt="Allstar Manager Logo" className="h-28 md:h-32 mb-6 object-contain drop-shadow-2xl" />
        )}
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white mb-2">
          {appName}
        </h1>
        <p className="text-muted-foreground">
          Silakan login untuk masuk ke Dashboard
        </p>
      </div>

      <Card className="w-full max-w-md shadow-2xl border-slate-200 dark:border-slate-800 relative z-10 bg-white/80 dark:bg-slate-950/80 backdrop-blur-xl">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl text-center">Login</CardTitle>
          <CardDescription className="text-center">
            Masukkan username dan password Anda
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            method="POST"
            action="/api/auth/login"
            onSubmit={onSubmit}
            className="space-y-4"
          >
            {error && (
              <div className="bg-destructive/15 text-destructive text-sm p-3 rounded-lg flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="username">Username</Label>
              <div className="relative">
                <User className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                <Input
                  id="username"
                  name="username"
                  type="text"
                  placeholder="admin"
                  required
                  value={usernameVal}
                  onChange={(e) => setUsernameVal(e.target.value)}
                  className="pl-9"
                  disabled={isLoading}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                <Input
                  id="password"
                  name="password"
                  type="password"
                  placeholder="••••••••"
                  required
                  value={passwordVal}
                  onChange={(e) => setPasswordVal(e.target.value)}
                  className="pl-9"
                  disabled={isLoading}
                />
              </div>
            </div>

            <Button
              type="submit"
              className="w-full bg-[#00A76F] hover:bg-[#007867] text-white mt-2"
              disabled={isLoading}
            >
              {isLoading ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              ) : null}
              {isLoading ? "Masuk..." : "Masuk"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <p className="text-center text-xs text-muted-foreground mt-8">
        Gunakan akun bawaan jika belum pernah mengubah.
      </p>
    </div>
  );
}
