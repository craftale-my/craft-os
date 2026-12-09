import { DocumentList } from './DocumentList'

const VOID_NOTE = 'Shows up to 100 entries per month. To change or void a posted document, use AutoCount.'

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
