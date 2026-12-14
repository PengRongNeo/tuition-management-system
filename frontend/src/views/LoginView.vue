<template>
  <div class="login-page">
    <div class="login-atmosphere" aria-hidden="true">
      <span class="orb orb-a"></span>
      <span class="orb orb-b"></span>
      <span class="orb orb-c"></span>
      <span class="grain"></span>
    </div>

    <div class="login-stage">
      <header class="login-brand">
        <img
          class="login-logo"
          src="/brand/tuition-at-pioneer-logo.png"
          alt="Tuition @ Pioneer logo"
          width="160"
          height="160"
        />
        <p class="login-brand-name">Tuition @ Pioneer</p>
        <p class="login-brand-tag">Admin portal</p>
      </header>

      <form class="login-panel" @submit.prevent="login">
        <div v-if="notice" class="notice" role="status">{{ notice }}</div>

        <div class="form-group">
          <label for="login-email">Email</label>
          <input
            id="login-email"
            type="email"
            v-model="email"
            required
            autocomplete="username"
            placeholder="admin@example.com"
          />
        </div>
        <div class="form-group">
          <label for="login-password">Password</label>
          <input
            id="login-password"
            type="password"
            v-model="password"
            required
            autocomplete="current-password"
            placeholder="Enter your password"
          />
        </div>

        <div v-if="error" class="error" role="alert">{{ error }}</div>

        <button type="submit" class="login-submit" :disabled="loading">
          {{ loading ? 'Signing in…' : 'Sign in' }}
        </button>
      </form>
    </div>
  </div>
</template>

<script>
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { signInWithEmailAndPassword } from 'firebase/auth'
import { api } from '../api'
import { auth } from '../firebase'

export default {
  name: 'LoginView',
  setup() {
    const email = ref('')
    const password = ref('')
    const error = ref('')
    const loading = ref(false)
    const router = useRouter()
    const route = useRoute()
    const notice = ref(
      route.query.reason === 'session-expired'
        ? 'Session expired. Please log in again.'
        : ''
    )

    const login = async () => {
      error.value = ''
      loading.value = true
      try {
        const { token } = await api.post('/api/auth/login', {
          email: email.value,
          password: password.value
        })
        api.setToken(token)
        try {
          await signInWithEmailAndPassword(auth, email.value, password.value)
        } catch (firebaseErr) {
          console.warn(
            '[auth] Firebase client sign-in failed; Firestore rules requiring request.auth will block this session.',
            firebaseErr
          )
        }
        router.push('/dashboard')
      } catch (err) {
        console.error('[login] failed', err)
        if (!err.status) {
          error.value =
            err.message ||
            'Could not reach backend. Check API URL or CORS.'
        } else if (err.status === 401) {
          error.value = 'Invalid credentials. Please try again.'
        } else {
          error.value = err.message || 'Login failed. Please try again.'
        }
      } finally {
        loading.value = false
      }
    }

    return {
      email,
      password,
      error,
      loading,
      notice,
      login
    }
  }
}
</script>

<style scoped>
.login-page {
  --login-ink: #1a1a1a;
  --login-muted: #6b6560;
  --login-surface: rgba(255, 252, 248, 0.92);
  --login-border: rgba(255, 255, 255, 0.55);
  --login-coral: #ff8f8f;
  --login-orange: #ff9933;
  --login-blue: #7eb8f0;
  --login-gold: #f0c419;
  --login-font: 'Poppins', 'Avenir Next', 'Segoe UI', sans-serif;

  position: relative;
  isolation: isolate;
  display: flex;
  justify-content: center;
  align-items: center;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 28px 18px;
  overflow: hidden;
  font-family: var(--login-font);
  color: var(--login-ink);
  background:
    radial-gradient(1200px 700px at 12% -10%, rgba(255, 153, 51, 0.28), transparent 55%),
    radial-gradient(900px 600px at 95% 15%, rgba(126, 184, 240, 0.32), transparent 50%),
    radial-gradient(800px 500px at 70% 110%, rgba(255, 143, 143, 0.22), transparent 45%),
    linear-gradient(160deg, #1c1917 0%, #2a2420 42%, #1a2330 100%);
}

.login-atmosphere {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
}

.orb {
  position: absolute;
  border-radius: 50%;
  filter: blur(40px);
  opacity: 0.55;
  animation: drift 14s ease-in-out infinite;
}

.orb-a {
  width: 280px;
  height: 280px;
  left: -60px;
  bottom: 8%;
  background: radial-gradient(circle, var(--login-orange), transparent 70%);
}

.orb-b {
  width: 220px;
  height: 220px;
  right: -40px;
  top: 18%;
  background: radial-gradient(circle, var(--login-blue), transparent 70%);
  animation-delay: -4s;
}

.orb-c {
  width: 180px;
  height: 180px;
  left: 42%;
  top: -40px;
  background: radial-gradient(circle, var(--login-coral), transparent 70%);
  animation-delay: -7s;
}

.grain {
  position: absolute;
  inset: 0;
  opacity: 0.08;
  background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
  background-size: 180px 180px;
  mix-blend-mode: soft-light;
}

.login-stage {
  position: relative;
  z-index: 1;
  width: min(100%, 420px);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 22px;
  animation: rise-in 700ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.login-brand {
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.login-logo {
  width: clamp(120px, 28vw, 168px);
  height: auto;
  border-radius: 28px;
  box-shadow:
    0 0 0 1px rgba(255, 255, 255, 0.12),
    0 18px 40px rgba(0, 0, 0, 0.35);
  animation: logo-glow 4.5s ease-in-out infinite;
}

.login-brand-name {
  margin: 4px 0 0;
  font-size: clamp(1.55rem, 4.5vw, 1.9rem);
  font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.15;
  color: #fffaf4;
  text-shadow: 0 2px 18px rgba(0, 0, 0, 0.35);
}

.login-brand-tag {
  margin: 0;
  font-size: 0.875rem;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(255, 248, 240, 0.68);
}

.login-panel {
  width: 100%;
  padding: 28px 24px 24px;
  border-radius: 20px;
  background: var(--login-surface);
  border: 1px solid var(--login-border);
  box-shadow:
    0 24px 48px rgba(0, 0, 0, 0.28),
    inset 0 1px 0 rgba(255, 255, 255, 0.7);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  animation: rise-in 900ms cubic-bezier(0.22, 1, 0.36, 1) 120ms both;
}

.login-panel :deep(.form-group),
.login-panel .form-group {
  margin-bottom: 16px;
}

.login-panel label {
  display: block;
  margin-bottom: 6px;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--login-muted);
}

.login-panel input {
  width: 100%;
  padding: 12px 14px;
  border: 1px solid #e7e1da;
  border-radius: 12px;
  background: #fff;
  font-family: inherit;
  font-size: 0.975rem;
  color: var(--login-ink);
  transition: border-color 180ms ease, box-shadow 180ms ease;
}

.login-panel input::placeholder {
  color: #a8a29a;
}

.login-panel input:focus {
  outline: none;
  border-color: var(--login-orange);
  box-shadow: 0 0 0 3px rgba(255, 153, 51, 0.22);
}

.notice {
  margin-bottom: 16px;
  padding: 11px 14px;
  border-radius: 12px;
  background: #fff7e6;
  color: #8a5a12;
  font-size: 0.875rem;
  line-height: 1.4;
  border: 1px solid #f3d7a0;
}

.error {
  margin: 4px 0 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #fff1f1;
  color: #b42318;
  font-size: 0.875rem;
  border: 1px solid #f5c2c0;
}

.login-submit {
  width: 100%;
  margin-top: 4px;
  padding: 13px 16px;
  border: none;
  border-radius: 999px;
  font-family: inherit;
  font-size: 0.975rem;
  font-weight: 650;
  letter-spacing: 0.01em;
  color: #1a1a1a;
  cursor: pointer;
  background: linear-gradient(135deg, var(--login-gold) 0%, var(--login-orange) 55%, var(--login-coral) 100%);
  box-shadow: 0 10px 24px rgba(255, 153, 51, 0.32);
  transition: transform 160ms ease, box-shadow 160ms ease, filter 160ms ease, opacity 160ms ease;
}

.login-submit:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 14px 28px rgba(255, 153, 51, 0.4);
  filter: saturate(1.05);
}

.login-submit:active:not(:disabled) {
  transform: translateY(0);
}

.login-submit:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

@keyframes rise-in {
  from {
    opacity: 0;
    transform: translateY(18px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes logo-glow {
  0%,
  100% {
    transform: translateY(0);
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.12),
      0 18px 40px rgba(0, 0, 0, 0.35),
      0 0 24px rgba(255, 153, 51, 0.18);
  }
  50% {
    transform: translateY(-4px);
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.18),
      0 22px 46px rgba(0, 0, 0, 0.4),
      0 0 36px rgba(126, 184, 240, 0.28);
  }
}

@keyframes drift {
  0%,
  100% {
    transform: translate3d(0, 0, 0) scale(1);
  }
  50% {
    transform: translate3d(18px, -22px, 0) scale(1.08);
  }
}

@media (max-width: 480px) {
  .login-page {
    padding: 20px 14px;
    align-items: flex-start;
    padding-top: max(28px, env(safe-area-inset-top));
  }

  .login-panel {
    padding: 22px 18px 20px;
    border-radius: 16px;
  }

  .login-logo {
    border-radius: 22px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .login-stage,
  .login-panel,
  .login-logo,
  .orb {
    animation: none;
  }
}
</style>
