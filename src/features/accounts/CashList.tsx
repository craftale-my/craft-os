import { DocumentList } from './DocumentList'

const VOID_NOTE = 'Shows up to 100 entries per month. Open a document to see it, print it, change it or void it.'

export function ReceiptListPage() {
  return (
    <DocumentList docType="receipt" title="Receipts" subtitle="Money received, in Craft OS and in AutoCount"
      newPath="/accounts/receipts/new" newLabel="New receipt" noun="receipts" footnote={VOID_NOTE} />
  )
}

export function PaymentListPage() {
  return (
    <DocumentList docType="payment" title="Payments" subtitle="Money paid out, in Craft OS and in AutoCount"
      newPath="/accounts/payments/new" newLabel="New payment" noun="payments" footnote={VOID_NOTE} />
  )
}

export function KnockOffListPage() {
  return (
    <DocumentList docType="knock_off" title="Open Items" subtitle="Knock-offs between a customer's or supplier's open documents"
      newPath="/accounts/knockoffs/new" newLabel="Match open items" noun="knock-offs" footnote={VOID_NOTE} />
  )
}

export function AllDocumentsPage() {
  return <DocumentList title="All documents" subtitle="Every document entered in Craft OS, whatever its type" />
}

export function VoidListPage() {
  return (
    <DocumentList docType="void" draftsOnly title="Voids" subtitle="Requests to void a document, waiting for someone else to approve them" />
  )
}

export function ChangeListPage() {
  return (
    <DocumentList docType="amend" draftsOnly title="Changes" subtitle="Changes to posted documents, waiting for someone else to approve them" />
  )
}
