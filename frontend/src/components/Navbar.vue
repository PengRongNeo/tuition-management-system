<template>
  <nav class="navbar">
    <div class="navbar-content">
      <router-link to="/dashboard" class="navbar-brand" @click="closeMobileNav">
        <img
          class="navbar-brand-mark"
          src="/brand/tuition-at-pioneer-mark.png"
          alt=""
          width="36"
          height="36"
          decoding="async"
        />
        <span class="navbar-brand-copy">
          <span class="navbar-brand-text">Tuition @ Pioneer</span>
          <span class="navbar-brand-sub">Admin</span>
        </span>
      </router-link>
      <button
        type="button"
        class="navbar-burger"
        :aria-expanded="mobileNavOpen ? 'true' : 'false'"
        aria-controls="navbar-mobile-links"
        aria-label="Open navigation menu"
        @click="toggleMobileNav"
      >
        <span class="navbar-burger-bar" aria-hidden="true" />
        <span class="navbar-burger-bar" aria-hidden="true" />
        <span class="navbar-burger-bar" aria-hidden="true" />
      </button>
      <div
        id="navbar-mobile-links"
        class="navbar-links"
        :class="{ 'is-open': mobileNavOpen }"
      >
        <router-link
          v-for="item in navLinks"
          :key="item.to"
          :to="item.to"
          @click="closeMobileNav"
        >
          {{ item.label }}
        </router-link>
        <button type="button" @click="onLogoutClick" class="btn btn-secondary btn-nav-logout">
          Logout
        </button>
      </div>
    </div>
  </nav>
</template>

<script>
import { ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { signOut } from 'firebase/auth'
import { api } from '../api'
import { auth } from '../firebase'
import { useAdminData } from '../composables/useAdminData'

export default {
  name: 'Navbar',
  setup() {
    const router = useRouter()
    const route = useRoute()
    const { clearAdminData } = useAdminData()

    const mobileNavOpen = ref(false)

    const navLinks = [
      { to: '/dashboard', label: 'Dashboard' },
      { to: '/classes', label: 'Classes' },
      { to: '/breaks', label: 'Breaks' },
      { to: '/teachers', label: 'Teachers' },
      { to: '/students', label: 'Students & Fees' },
      { to: '/results', label: 'Results' },
      { to: '/past-data', label: 'View Past Data' }
    ]

    const closeMobileNav = () => {
      mobileNavOpen.value = false
    }

    const toggleMobileNav = () => {
      mobileNavOpen.value = !mobileNavOpen.value
    }

    watch(
      () => route.fullPath,
      () => {
        closeMobileNav()
      }
    )

    const logout = async () => {
      clearAdminData()
      api.clearToken()
      try {
        await signOut(auth)
      } catch (err) {
        console.warn('[auth] Firebase signOut failed:', err)
      }
      router.push('/login')
    }

    const onLogoutClick = async () => {
      closeMobileNav()
      await logout()
    }

    return {
      navLinks,
      mobileNavOpen,
      toggleMobileNav,
      closeMobileNav,
      onLogoutClick
    }
  }
}
</script>

<style scoped>
.navbar-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  color: var(--color-text);
  min-width: 0;
}

.navbar-brand-mark {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  flex-shrink: 0;
  box-shadow: 0 0 0 1px rgba(28, 25, 23, 0.08);
  object-fit: cover;
  background: #111;
}

.navbar-brand-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.15;
}

.navbar-brand-text {
  font-size: 1.02rem;
  font-weight: 700;
  letter-spacing: -0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.navbar-brand-sub {
  font-size: 0.6875rem;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-text-muted);
}

.navbar-brand:hover .navbar-brand-text {
  color: var(--color-primary-hover);
}

.btn-nav-logout {
  font-size: 0.875rem;
}

.navbar-burger {
  display: none;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  width: 44px;
  height: 44px;
  padding: 10px;
  margin: 0;
  border: 1px solid var(--color-border, #e2e8f0);
  border-radius: var(--radius-md, 8px);
  background: var(--color-surface, #fff);
  cursor: pointer;
  flex-shrink: 0;
  box-sizing: border-box;
}

.navbar-burger:focus-visible {
  outline: 2px solid var(--color-primary, #e8872a);
  outline-offset: 2px;
}

.navbar-burger-bar {
  display: block;
  height: 2px;
  width: 100%;
  border-radius: 1px;
  background: var(--color-text, #0f172a);
}

/* -- Mobile (<= 768px): hamburger + full-width vertical menu ------------- */
@media (max-width: 768px) {
  :deep(.navbar-content) {
    flex-wrap: wrap;
    align-items: center;
    row-gap: 0;
    column-gap: 12px;
    padding: 8px 0;
    max-width: 100%;
    overflow-x: hidden;
  }

  .navbar-brand {
    flex: 1 1 auto;
    min-width: 0;
  }

  .navbar-burger {
    display: inline-flex;
  }

  :deep(.navbar-links) {
    display: none;
    flex-direction: column;
    align-items: stretch;
    flex: 1 1 100%;
    width: 100%;
    max-width: 100%;
    gap: 4px;
    margin: 0;
    padding: 10px 0 12px;
    border-top: 1px solid var(--color-border, #e2e8f0);
    box-sizing: border-box;
  }

  :deep(.navbar-links.is-open) {
    display: flex;
  }

  :deep(.navbar-links a) {
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    padding: 12px 14px;
    font-size: 0.9375rem;
    white-space: normal;
    text-align: left;
  }

  :deep(.navbar-links .btn) {
    width: 100%;
    max-width: 100%;
    margin: 6px 0 0;
    padding: 12px 14px;
    box-sizing: border-box;
  }

  .navbar-brand-mark {
    width: 32px;
    height: 32px;
    border-radius: 9px;
  }

  .navbar-brand-text {
    font-size: 0.95rem;
  }

  .navbar-brand-sub {
    font-size: 0.625rem;
  }
}
</style>
