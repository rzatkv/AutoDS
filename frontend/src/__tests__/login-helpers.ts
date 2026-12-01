import { fireEvent, screen, waitFor } from '@testing-library/react'

/** Solve a math challenge question ("3 + 4 = ?" / "9 - 2 = ?"). */
export function solveQuestion(text: string): string {
  const m = text.match(/(\d+)\s*([+-])\s*(\d+)\s*=\s*\?/)
  if (!m) throw new Error(`unparsable challenge: ${text}`)
  const a = Number(m[1])
  const b = Number(m[3])
  return String(m[2] === '+' ? a + b : a - b)
}

/**
 * Fill the login page's custom-captcha answer once the challenge has
 * loaded. Captcha is ON by default (custom, offline), so every UI
 * login flow must solve it before submitting — otherwise the mock
 * (like the real backend) refuses the login with "captcha failed".
 */
export async function solveLoginCaptcha(): Promise<void> {
  const q = await waitFor(() => screen.getByTestId('login-captcha-question'))
  fireEvent.change(screen.getByTestId('login-captcha-answer'), {
    target: { value: solveQuestion(q.textContent || '') },
  })
}
