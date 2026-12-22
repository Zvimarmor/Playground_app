import { Navigate, Route, Routes } from 'react-router-dom'
import CustomerView from './views/CustomerView'
import DoorView from './views/DoorView'
import AdminView from './views/AdminView'
import FindPhotosView from './views/FindPhotosView'
import PhotosAdminView from './views/PhotosAdminView'
import ExpensesView from './views/ExpensesView'
import OfferView from './views/OfferView'
import { isConfigured } from './lib/supabase'
import MissingConfig from './components/MissingConfig'

export default function App() {
  if (!isConfigured) return <MissingConfig />

  return (
    <Routes>
      <Route path="/" element={<CustomerView />} />
      <Route path="/door" element={<DoorView />} />
      <Route path="/admin" element={<AdminView />} />
      <Route path="/admin/photos" element={<PhotosAdminView />} />
      <Route path="/admin/expenses" element={<ExpensesView />} />
      <Route path="/find-photos" element={<FindPhotosView />} />
      <Route path="/offer/:token" element={<OfferView />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
