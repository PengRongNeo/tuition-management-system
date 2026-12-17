import { createRouter, createWebHistory } from 'vue-router'
import { api } from '../api'
import { loadAdminData } from '../composables/useAdminData'

const routes = [
  {
    path: '/',
    redirect: '/login'
  },
  {
    path: '/login',
    name: 'Login',
    component: () => import('../views/LoginView.vue'),
    meta: { requiresGuest: true }
  },
  {
    path: '/dashboard',
    name: 'Dashboard',
    component: () => import('../views/DashboardView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/classes',
    name: 'Classes',
    component: () => import('../views/ClassesView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/class/:id',
    name: 'Class',
    component: () => import('../views/ClassView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/lesson/:classId',
    name: 'LessonSubmission',
    component: () => import('../views/LessonSubmissionView.vue')
  },
  {
    path: '/students',
    name: 'Students',
    component: () => import('../views/StudentsView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/teachers',
    name: 'Teachers',
    component: () => import('../views/TeachersView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/past-data',
    name: 'PastData',
    component: () => import('../views/PastDataView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/breaks',
    name: 'Breaks',
    component: () => import('../views/BreaksView.vue'),
    meta: { requiresAuth: true }
  },
  {
    path: '/results',
    name: 'Results',
    component: () => import('../views/ResultsView.vue'),
    meta: { requiresAuth: true }
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

/** Prefetch entity keys only — lessons/attendance load by period in each view. */
const ROUTE_ADMIN_NEEDS = {
  Dashboard: ['students', 'classes', 'teachers', 'pendingStudents'],
  Classes: ['students', 'classes', 'teachers'],
  Class: ['students'],
  Teachers: ['teachers'],
  Students: ['students', 'classes', 'pendingStudents'],
  PastData: ['students', 'classes', 'teachers'],
  Breaks: ['classes'],
  Results: ['students', 'classes']
}

router.beforeEach((to, from, next) => {
  const requiresAuth = to.matched.some(record => record.meta.requiresAuth)
  const requiresGuest = to.matched.some(record => record.meta.requiresGuest)
  const token = api.getToken()

  if (requiresAuth && !token) {
    next('/login')
  } else if (requiresGuest && token) {
    next('/dashboard')
  } else {
    if (requiresAuth && token) {
      const needs = ROUTE_ADMIN_NEEDS[to.name]
      if (needs) void loadAdminData({ needs })
    }
    next()
  }
})

export default router
