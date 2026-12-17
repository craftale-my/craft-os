import { lazy, Suspense } from 'react'
import type { ReactNode } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './features/auth/AuthContext'
import { ErrorBoundary } from './shared/components/ErrorBoundary'
import { LookupsProvider } from './shared/lib/lookups'
import { effectiveSystemRole } from './shared/lib/permissions'
import { ProtectedRoute, OnboardingRoute } from './features/auth/ProtectedRoute'
import { Sidebar } from './shared/components/Sidebar'
import { LoginPage } from './features/auth/Login'
import { RegisterPage } from './features/auth/Register'
import { ForgotPasswordPage } from './features/auth/ForgotPassword'
import { ResetPasswordPage } from './features/auth/ResetPassword'
import { OnboardingPage } from './features/onboarding/Onboarding'
import DirectoryPage from './features/team/Directory'
import ReviewsPage from './features/team/Reviews'
import { StaffProfilePage } from './features/staff/StaffProfile'
import ProbationReviewPage from './features/reviews/ProbationReview'
import TasksPage from './features/tasks/Tasks'
import TasksArchivePage from './features/tasks/TasksArchive'
import ProjectsPage from './features/tasks/Projects'
import ProjectDetailPage from './features/tasks/ProjectDetail'
import SettingsPage from './features/settings/Settings'
import MenuRoutes from './features/pos/menu/MenuRoutes'
import PosPage from './features/pos/order/PosPage'
import PosSettingsPage from './features/pos/order/PosSettingsPage'
import DevicesPage from './features/pos/devices/DevicesPage'
import ReportsPage from './features/pos/reports/ReportsPage'
import MembersPage from './features/pos/members/MembersPage'
import EinvoicePage from './features/pos/einvoice/EinvoicePage'
import { EinvoiceProblemBanner } from './features/pos/einvoice/EinvoiceProblemBanner'
import HrAttendancePage from './features/hr/HrAttendance'
import HrSalaryPage from './features/hr/HrSalary'
import HrLeavePage from './features/hr/HrLeave'
import HrClaimsPage from './features/hr/HrClaims'
import SchedulePage from './features/schedule/Schedule'
import FeedbackPage from './features/feedback/FeedbackPage'
import OrgChartPage from './features/orgchart/OrgChart'
// Lazy: the Handbook carries a rich-text editor that no other page needs.
const HandbookPage = lazy(() => import('./features/handbook/HandbookPage'))
const HandbookArticlePage = lazy(() => import('./features/handbook/ArticlePage'))
const HandbookEditorPage = lazy(() => import('./features/handbook/ArticleEditorPage'))
import ConfirmationPage from './features/confirmation/ConfirmationPage'
import SuppliersPage from './features/procurement/Suppliers'
import ItemsPage from './features/procurement/Items'
import ItemDetailPage from './features/procurement/ItemDetail'
import PurchaseOrdersPage from './features/procurement/PurchaseOrders'
import PurchaseOrderNewPage from './features/procurement/PurchaseOrderNew'
import PurchaseOrderDetailPage from './features/procurement/PurchaseOrderDetail'
import ReceivingListPage from './features/procurement/ReceivingList'
import ReceivingPage from './features/procurement/Receiving'
import TransfersPage from './features/procurement/Transfers'
import TransferShipPage from './features/procurement/TransferShip'
import WastagePage from './features/procurement/Wastage'
import StockCountsPage from './features/procurement/StockCounts'
import StockCountSessionPage from './features/procurement/StockCountSession'
import StockCountSetupPage from './features/procurement/StockCountSetup'
import RecipesPage from './features/procurement/Recipes'
import RecipeNewPage from './features/procurement/RecipeNew'
import RecipeDetailPage from './features/procurement/RecipeDetail'
import ProducePage from './features/procurement/Produce'
import MenuCostingPage from './features/procurement/MenuCosting'
import MenuRecipeEditorPage from './features/procurement/MenuRecipeEditor'
import CalendarPage from './features/calendar/Calendar'
import LaunchesPage from './features/launches/Launches'
import LaunchDetailPage from './features/launches/LaunchDetail'
import MyLaunchTasksPage from './features/launches/MyLaunchTasks'
import InventoryPage from './features/procurement/Inventory'
import InventoryDetailPage from './features/procurement/InventoryDetail'
import AccountsOverviewPage from './features/accounts/AccountsOverview'
import JournalListPage from './features/accounts/JournalList'
import JournalFormPage from './features/accounts/JournalForm'
import ApprovalsPage from './features/accounts/Approvals'
import CashFormPage from './features/accounts/CashForm'
import KnockOffFormPage from './features/accounts/KnockOffForm'
import { AllDocumentsPage, ChangeListPage, KnockOffListPage, PaymentListPage, ReceiptListPage, VoidListPage } from './features/accounts/CashList'
import DocumentViewPage from './features/accounts/DocumentView'
import VoidFormPage from './features/accounts/VoidForm'
import ChangeFormPage from './features/accounts/ChangeFormPage'
import PrintDocumentPage from './features/accounts/PrintDocument'
import AccountsSettingsPage from './features/accounts/AccountsSettings'
import TradeFormPage from './features/accounts/TradeForm'
import { BillListPage, CreditNoteListPage, InvoiceListPage, PurchaseOrderListPage, PurchaseReturnListPage, QuotationListPage } from './features/accounts/TradeList'
import { CustomerListPage, SupplierListPage } from './features/accounts/PartyList'
import PartyPage from './features/accounts/PartyPage'
import StatementPage from './features/accounts/StatementPage'
import PrintStatementPage from './features/accounts/PrintStatement'
import PartyFormPage from './features/accounts/PartyForm'
import AgingPage from './features/accounts/AgingPage'

function AppLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <div className="min-h-screen bg-[#F5F0E8]">
      <Sidebar />
      {/* key=pathname:换页即复位。Sidebar(含反馈按钮)在 boundary 之外,页面崩了仍可用。 */}
      <main className="sm:ml-60 pt-14 sm:pt-0 min-h-screen pb-[calc(5rem+env(safe-area-inset-bottom))]">
        <EinvoiceProblemBanner />
        <ErrorBoundary key={pathname}>{children}</ErrorBoundary>
      </main>
    </div>
  )
}

function DeactivatedScreen() {
  const { signOut } = useAuth()
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[#F5F0E8] px-6 text-center">
      <div className="text-4xl mb-4">🔒</div>
      <h1 className="text-xl font-bold text-brown-dark mb-2">Account Deactivated</h1>
      <p className="text-sm text-brown-muted max-w-sm mb-6">
        This account has been marked as resigned and can no longer access Craft OS.
        Please contact your manager if you believe this is a mistake.
      </p>
      <button
        onClick={signOut}
        className="px-5 py-2.5 rounded-xl bg-[#C4813A] text-white text-sm font-semibold hover:bg-[#A86C2C] transition-colors"
      >
        Sign Out
      </button>
    </div>
  )
}

function AuthSpinner() {
  return (
    <div className="min-h-screen bg-cream flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-2 border-[#8B6344] border-t-transparent animate-spin" />
    </div>
  )
}

function AppRoutes() {
  const { user, staff, loading } = useAuth()

  // Auth is still settling. `user && !staff` covers the post-login window where
  // the session exists but the staff profile hasn't been fetched yet — without
  // this guard the app briefly renders routes with no staff and ping-pongs
  // between /profile and /login (blank screen until you refresh).
  // A genuinely missing staff row signs the user out (see AuthContext), which
  // clears `user` and drops through to /login rather than spinning forever.
  if (loading || (user && !staff)) {
    return <AuthSpinner />
  }

  // Resigned staff are blocked from using the app entirely (data is retained).
  if (user && staff?.status === 'resigned') {
    return <DeactivatedScreen />
  }

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <RegisterPage />} />
      <Route
        path="/forgot-password"
        element={user ? <Navigate to="/" replace /> : <ForgotPasswordPage />}
      />
      {/* Not gated on `user`: the recovery link establishes a session before this
          renders, so redirecting authenticated users away would break the flow. */}
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      <Route
        path="/onboarding"
        element={
          <OnboardingRoute>
            <OnboardingPage />
          </OnboardingRoute>
        }
      />

      <Route
        path="/team"
        element={
          <ProtectedRoute requireCap="view_team">
            <AppLayout><DirectoryPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/team/reviews"
        element={
          <ProtectedRoute requireCap="conduct_reviews">
            <AppLayout><ReviewsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/team/tasks"
        element={
          <ProtectedRoute requireCap="view_team">
            <AppLayout><TasksPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      {/* 一定要放在 /team/tasks 后面:上面那条是精确匹配(没有写成 /team/tasks/*
          之类的通配),所以顺序其实不影响谁吃到谁 —— 但摆在这里让读代码的人
          一眼看出这是同一个功能区块底下的子路由,不必扫过整份 Routes 才找到。 */}
      <Route
        path="/team/tasks/archive"
        element={
          <ProtectedRoute requireCap="view_team">
            <AppLayout><TasksArchivePage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/team/confirmation"
        element={
          <ProtectedRoute requireCap="conduct_reviews">
            <AppLayout><ConfirmationPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/team/projects"
        element={
          <ProtectedRoute requireCap="view_team">
            <AppLayout><ProjectsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      {/* 单一专案:清单每一列都连到这里,在此之前它掉进 * 的 catch-all。 */}
      <Route
        path="/team/projects/:id"
        element={
          <ProtectedRoute requireCap="view_team">
            <AppLayout><ProjectDetailPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      {/* 旧入口:保留至少一个发布周期,覆盖书签与已安装 PWA */}
      <Route path="/dashboard" element={<Navigate to="/team" replace />} />
      <Route path="/tasks" element={<Navigate to="/team/tasks" replace />} />

      <Route
        path="/staff/:id"
        element={
          <ProtectedRoute requireCap="view_team">
            <AppLayout><StaffProfilePage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/profile"
        element={
          <ProtectedRoute>
            <AppLayout><StaffProfilePage selfView /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/feedback"
        element={
          <ProtectedRoute>
            <AppLayout><FeedbackPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/handbook"
        element={<ProtectedRoute><AppLayout><Suspense fallback={null}><HandbookPage /></Suspense></AppLayout></ProtectedRoute>}
      />
      <Route
        path="/handbook/new"
        element={<ProtectedRoute requireCap="manage_handbook"><AppLayout><Suspense fallback={null}><HandbookEditorPage /></Suspense></AppLayout></ProtectedRoute>}
      />
      <Route
        path="/handbook/:id"
        element={<ProtectedRoute><AppLayout><Suspense fallback={null}><HandbookArticlePage /></Suspense></AppLayout></ProtectedRoute>}
      />
      <Route
        path="/handbook/:id/edit"
        element={<ProtectedRoute requireCap="manage_handbook"><AppLayout><Suspense fallback={null}><HandbookEditorPage /></Suspense></AppLayout></ProtectedRoute>}
      />

      <Route
        path="/calendar"
        element={<ProtectedRoute><AppLayout><CalendarPage /></AppLayout></ProtectedRoute>}
      />
      <Route
        path="/launches"
        element={<ProtectedRoute requireCap="view_team"><AppLayout><LaunchesPage /></AppLayout></ProtectedRoute>}
      />
      {/* Every staff member: the people a launch task is given to are often not management. */}
      <Route
        path="/launches/my-tasks"
        element={<ProtectedRoute><AppLayout><MyLaunchTasksPage /></AppLayout></ProtectedRoute>}
      />
      <Route
        path="/launches/:id"
        element={<ProtectedRoute requireCap="view_team"><AppLayout><LaunchDetailPage /></AppLayout></ProtectedRoute>}
      />
      <Route
        path="/org-chart"
        element={
          <ProtectedRoute>
            <AppLayout><OrgChartPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/probation/:staffId"
        element={
          <ProtectedRoute requireCap="conduct_reviews">
            <AppLayout><ProbationReviewPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route path="/missions" element={<Navigate to="/profile" replace />} />
      <Route path="/team/missions" element={<Navigate to="/team" replace />} />

      <Route
        path="/hr/attendance"
        element={
          <ProtectedRoute>
            <AppLayout><HrAttendancePage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/hr/salary"
        element={
          <ProtectedRoute>
            <AppLayout><HrSalaryPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/hr/leave"
        element={
          <ProtectedRoute>
            <AppLayout><HrLeavePage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/hr/claims"
        element={
          <ProtectedRoute>
            <AppLayout><HrClaimsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/schedule"
        element={
          <ProtectedRoute>
            <AppLayout><SchedulePage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route path="/pos" element={<ProtectedRoute><AppLayout><PosPage /></AppLayout></ProtectedRoute>} />

      <Route
        path="/pos/reports"
        element={
          <ProtectedRoute requireCap="access_settings">
            <AppLayout><ReportsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/pos/members"
        element={
          <ProtectedRoute requireCap="access_settings">
            <AppLayout><MembersPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/pos/settings"
        element={
          <ProtectedRoute requireCap="access_settings">
            <AppLayout><PosSettingsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/pos/devices"
        element={
          <ProtectedRoute requireCap="access_settings">
            <AppLayout><DevicesPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/pos/einvoice"
        element={
          <ProtectedRoute requireCap="access_settings">
            <AppLayout><EinvoicePage /></AppLayout>
          </ProtectedRoute>
        }
      />
      <Route path="/accounts" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><AccountsOverviewPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/journal" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><JournalListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/journal/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><JournalFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/journal/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><JournalFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/documents" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><AllDocumentsPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/receipts" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><ReceiptListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/receipts/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><CashFormPage kind="receipt" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/receipts/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><CashFormPage kind="receipt" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/payments" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PaymentListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/payments/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><CashFormPage kind="payment" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/payments/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><CashFormPage kind="payment" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/invoices" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><InvoiceListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/invoices/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="invoice" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/invoices/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="invoice" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/quotations" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><QuotationListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/quotations/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="quotation" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/quotations/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="quotation" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/credit-notes" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><CreditNoteListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/credit-notes/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="credit_note" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/credit-notes/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="credit_note" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/bills" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><BillListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/bills/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="purchase_invoice" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/bills/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="purchase_invoice" /></AppLayout></ProtectedRoute>} />
      {/* new and drafts/:id are declared before :code so a record code can never swallow them. */}
      <Route path="/accounts/customers" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><CustomerListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/customers/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PartyFormPage side="customer" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/customers/drafts/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PartyFormPage side="customer" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/customers/:code" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PartyPage side="customer" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/customers/:code/statement" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><StatementPage side="customer" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/suppliers" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><SupplierListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/suppliers/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PartyFormPage side="supplier" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/suppliers/drafts/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PartyFormPage side="supplier" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/suppliers/:code" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PartyPage side="supplier" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/suppliers/:code/statement" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><StatementPage side="supplier" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/aging" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><AgingPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/purchase-orders" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PurchaseOrderListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/purchase-orders/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="purchase_order" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/purchase-orders/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="purchase_order" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/purchase-returns" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><PurchaseReturnListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/purchase-returns/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="purchase_return" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/purchase-returns/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><TradeFormPage kind="purchase_return" /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/knockoffs" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><KnockOffListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/knockoffs/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><KnockOffFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/knockoffs/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><KnockOffFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/view/:docType/:docNo" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><DocumentViewPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/changes" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><ChangeListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/changes/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><ChangeFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/changes/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><ChangeFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/voids" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><VoidListPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/voids/new" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><VoidFormPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/voids/:id" element={<ProtectedRoute requireCap="accounts_entry"><AppLayout><VoidFormPage /></AppLayout></ProtectedRoute>} />
      {/* The sheet is the whole page: no menu or header around it, so it prints clean. */}
      <Route path="/accounts/print/statement/:side/:code" element={<ProtectedRoute requireCap="accounts_entry"><PrintStatementPage /></ProtectedRoute>} />
      <Route path="/accounts/print/:docType/:docNo" element={<ProtectedRoute requireCap="accounts_entry"><PrintDocumentPage /></ProtectedRoute>} />
      <Route path="/accounts/approvals" element={<ProtectedRoute requireCap="accounts_approve"><AppLayout><ApprovalsPage /></AppLayout></ProtectedRoute>} />
      <Route path="/accounts/settings" element={<ProtectedRoute requireCap="accounts_approve"><AppLayout><AccountsSettingsPage /></AppLayout></ProtectedRoute>} />

      <Route
        path="/menu/*"
        element={
          <ProtectedRoute requireCap="manage_menu">
            <AppLayout><MenuRoutes /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/suppliers"
        element={
          <ProtectedRoute requireCap="manage_procurement">
            <AppLayout><SuppliersPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/items"
        element={
          <ProtectedRoute requireCap="manage_procurement">
            <AppLayout><ItemsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      {/* Detail is readable by anyone who can raise a PO — they need to see
          prices and stock — while the Items list stays manager-only. */}
      <Route
        path="/procurement/items/:id"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><ItemDetailPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/orders"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><PurchaseOrdersPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      {/* Before /orders/:id so "new" isn't swallowed as an id. */}
      <Route
        path="/procurement/orders/new"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><PurchaseOrderNewPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/orders/:id"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><PurchaseOrderDetailPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/receiving"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><ReceivingListPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/receiving/:poId"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><ReceivingPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/transfers"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><TransfersPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/transfers/:poId/ship"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><TransferShipPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/wastage"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><WastagePage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/stock-counts"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><StockCountsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/stock-counts/setup"
        element={
          <ProtectedRoute requireCap="manage_procurement">
            <AppLayout><StockCountSetupPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/stock-counts/:id"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><StockCountSessionPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/recipes"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><RecipesPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/menu-costing"
        element={
          <ProtectedRoute requireCap="manage_procurement">
            <AppLayout><MenuCostingPage /></AppLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/procurement/menu-costing/:variantId"
        element={
          <ProtectedRoute requireCap="manage_procurement">
            <AppLayout><MenuRecipeEditorPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      {/* Managers only — the page itself explains that to everyone else. */}
      <Route
        path="/procurement/recipes/new"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><RecipeNewPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/recipes/:itemId"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><RecipeDetailPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/recipes/:itemId/produce"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><ProducePage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/inventory"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><InventoryPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      {/* Alias for the Stock on Hand page. */}
      <Route
        path="/procurement/stock"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <Navigate to="/procurement/inventory" replace />
          </ProtectedRoute>
        }
      />

      <Route
        path="/procurement/inventory/:itemId"
        element={
          <ProtectedRoute requireCap="use_procurement">
            <AppLayout><InventoryDetailPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/settings"
        element={
          <ProtectedRoute requireCap="access_settings">
            <AppLayout><SettingsPage /></AppLayout>
          </ProtectedRoute>
        }
      />

      <Route
        path="/"
        element={
          user
            ? <Navigate to={
                effectiveSystemRole(staff) !== 'staff'
                  ? '/team'
                  : '/profile'
              } replace />
            : <Navigate to="/login" replace />
        }
      />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <LookupsProvider>
          <div className="min-h-screen bg-cream text-brown-dark font-body">
            <AppRoutes />
          </div>
        </LookupsProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
