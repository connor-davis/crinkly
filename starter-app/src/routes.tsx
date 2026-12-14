import {
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { areas } from './model'
import { Legal } from './Legal'
import {
  Shell,
  Championship,
  Access,
  SchedulePage,
  RulesPage,
  BoardPage,
  FixturePage,
  Cinema,
  Missing,
} from './screens'
const root = createRootRoute({ component: Shell, notFoundComponent: Missing })
const routes = [
  createRoute({
    getParentRoute: () => root,
    path: '/privacy',
    component: () => <Legal />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/terms',
    component: () => <Legal termsPage />,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/setup',
    component: Championship,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/',
    component: Championship,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/bracket',
    component: BoardPage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/schedule',
    component: SchedulePage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/matches/$matchId',
    component: FixturePage,
  }),
  createRoute({
    getParentRoute: () => root,
    path: '/rules',
    component: RulesPage,
  }),
  createRoute({ getParentRoute: () => root, path: '/tv', component: Cinema }),
  createRoute({
    getParentRoute: () => root,
    path: '/account',
    component: Access,
  }),
  ...Object.values(areas)
    .flat()
    .map(([path]) =>
      createRoute({ getParentRoute: () => root, path, component: Access }),
    ),
]
export const router = createRouter({
  routeTree: root.addChildren(routes),
  scrollRestoration: true,
})
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
