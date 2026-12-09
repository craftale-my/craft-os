import { DocumentList } from './DocumentList'

const VOID_NOTE = 'Shows up to 100 entries per month. Open a document to see it, print it or void it.'

export function InvoiceListPage() {
  return (
    <DocumentList docType="invoice" title="Invoices" subtitle="Sales invoices, in Craft OS and in AutoCount"
      newPath="/accounts/invoices/new" newLabel="New invoice" noun="invoices" footnote={VOID_NOTE} />
  )
}

export function QuotationListPage() {
  return (
    <DocumentList docType="quotation" title="Quotations" subtitle="Quotations to customers, in Craft OS and in AutoCount"
      newPath="/accounts/quotations/new" newLabel="New quotation" noun="quotations" footnote={VOID_NOTE} />
  )
}

export function CreditNoteListPage() {
  return (
    <DocumentList docType="credit_note" title="Credit Notes" subtitle="Credits given to customers, in Craft OS and in AutoCount"
      newPath="/accounts/credit-notes/new" newLabel="New credit note" noun="credit notes" footnote={VOID_NOTE} />
  )
}

export function BillListPage() {
  return (
    <DocumentList docType="purchase_invoice" title="Purchase Invoices" subtitle="Suppliers' bills, in Craft OS and in AutoCount"
      newPath="/accounts/bills/new" newLabel="New purchase invoice" noun="purchase invoices" footnote={VOID_NOTE} />
  )
}

export function PurchaseOrderListPage() {
  return (
    <DocumentList docType="purchase_order" title="Purchase Orders" subtitle="Orders placed with suppliers, in Craft OS and in AutoCount"
      newPath="/accounts/purchase-orders/new" newLabel="New purchase order" noun="purchase orders" footnote={VOID_NOTE} />
  )
}

export function PurchaseReturnListPage() {
  return (
    <DocumentList docType="purchase_return" title="Purchase Returns" subtitle="Goods sent back to suppliers, in Craft OS and in AutoCount"
      newPath="/accounts/purchase-returns/new" newLabel="New purchase return" noun="purchase returns" footnote={VOID_NOTE} />
  )
}
