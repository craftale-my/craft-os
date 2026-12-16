// src/features/pos/menu/MenuRoutes.tsx
import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import MenuShell from './MenuShell'
import ProductListPage from './ProductListPage'
import ProductEditorPage from './ProductEditorPage'
import CatalogsPage from './CatalogsPage'
import CatalogGridPage from './CatalogGridPage'
import GroupListPage from './GroupListPage'
import GroupEditorPage from './GroupEditorPage'
import CategoriesPage from './CategoriesPage'
import SchedulesPage from './SchedulesPage'
import ScheduleEditorPage from './ScheduleEditorPage'
import MenuImportPage from './MenuImportPage'
import FeedmeSyncPage from './FeedmeSyncPage'
import TakeawayFeesPage from './TakeawayFeesPage'
import PrintRoutesPage from './PrintRoutesPage'

/** A fresh editor per product: nothing typed for one product can leak into another. */
function ProductEditorRoute() {
  const { id } = useParams<{ id: string }>()
  return <ProductEditorPage key={id ?? 'new'} productId={id ?? null} />
}

function CatalogGridRoute() {
  const { id = '' } = useParams<{ id: string }>()
  return <CatalogGridPage key={id} catalogId={id} />
}

function ScheduleEditorRoute() {
  const { id } = useParams<{ id: string }>()
  return <ScheduleEditorPage key={id ?? 'new'} scheduleId={id ?? null} />
}

function GroupEditorRoute() {
  const { id } = useParams<{ id: string }>()
  return <GroupEditorPage key={id ?? 'new'} groupId={id ?? null} />
}

/** Everything under /menu (App.tsx gates it on Edit menu), inside the sub-menu frame. */
export default function MenuRoutes() {
  return (
    <MenuShell>
      <Routes>
        <Route index element={<ProductListPage />} />
        <Route path="products/new" element={<ProductEditorRoute />} />
        <Route path="products/:id" element={<ProductEditorRoute />} />
        <Route path="catalogs" element={<CatalogsPage />} />
        <Route path="catalogs/:id" element={<CatalogGridRoute />} />
        <Route path="groups" element={<GroupListPage />} />
        <Route path="groups/new" element={<GroupEditorRoute />} />
        <Route path="groups/:id" element={<GroupEditorRoute />} />
        <Route path="categories" element={<CategoriesPage />} />
        <Route path="takeaway-fees" element={<TakeawayFeesPage />} />
        <Route path="print-routes" element={<PrintRoutesPage />} />
        <Route path="schedules" element={<SchedulesPage />} />
        <Route path="schedules/new" element={<ScheduleEditorRoute />} />
        <Route path="schedules/:id" element={<ScheduleEditorRoute />} />
        <Route path="import" element={<MenuImportPage />} />
        <Route path="sync" element={<FeedmeSyncPage />} />
        <Route path="*" element={<Navigate to="/menu" replace />} />
      </Routes>
    </MenuShell>
  )
}
