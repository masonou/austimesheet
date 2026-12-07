"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function PaymentRefresh() {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) router.refresh(); }, 5000);
    return () => clearInterval(id);
  }, [router]);
  return null;
}
