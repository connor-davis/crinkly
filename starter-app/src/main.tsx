import { createRoot } from 'react-dom/client'
import { RouterProvider } from '@tanstack/react-router'
import './style.css'
import { router } from './routes'
import { TooltipProvider } from './components/ui/tooltip'

const root = createRoot(document.getElementById('root')!)
root.render(
  <TooltipProvider>
    <RouterProvider router={router} />
  </TooltipProvider>,
)
