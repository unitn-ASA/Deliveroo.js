import { createRouter, createWebHistory } from 'vue-router'
import InfoView from '../views/InfoView.vue'
import MainView from '../views/MainView.vue'
import LiteView from '../views/LiteView.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'main',
      component: MainView
    },
    {
      path: '/lite',
      name: 'lite',
      component: LiteView
    },
    {
      path: '/info',
      name: 'info',
      component: InfoView
    },
  ]
})

export default router
