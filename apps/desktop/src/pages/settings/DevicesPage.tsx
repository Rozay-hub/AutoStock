import { useEffect, useState } from 'react'
import { Button, Card } from '@/components/ui'

type DeviceRow = {
  device_id: string
  business_id: string
  user_id: string | null
  user_name: string | null
  device_name: string | null
  is_revoked: boolean
  revoked_at: string | null
  revoked_by: string | null
  last_seen_at: string | null
  created_at: string | null
}

export function DevicesPage() {
  const [devices, setDevices] = useState<DeviceRow[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [workingId, setWorkingId] = useState<string | null>(null)
  const [currentDeviceId, setCurrentDeviceId] = useState<string>('')

  const loadDevices = async (showSpinner: boolean) => {
    if (showSpinner) setLoading(true)
    setRefreshing(true)
    try {
      const current = await window.electronAPI.sync.deviceId()
      if (current.success && current.data) {
        setCurrentDeviceId(current.data)
      }
      const result = await window.electronAPI.devices.listOnline()
      if (!result.success) {
        throw new Error(result.error || 'Failed to load devices')
      }
      setDevices(result.data || [])
    } catch (error: any) {
      alert(error?.message || 'Failed to load devices')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    void loadDevices(true)
  }, [])

  const revokeDevice = async (device: DeviceRow) => {
    const label = device.device_name || device.user_name || device.device_id
    const reason = window.prompt('Reason for revocation (optional):', '') || ''
    const confirmed = window.confirm(`Revoke device "${label}"?`)
    if (!confirmed) return

    setWorkingId(device.device_id)
    try {
      const result = await window.electronAPI.devices.revokeOnline(device.device_id, reason.trim() || undefined)
      if (!result.success) {
        throw new Error(result.error || 'Failed to revoke device')
      }
      await loadDevices(false)
    } catch (error: any) {
      alert(error?.message || 'Failed to revoke device')
    } finally {
      setWorkingId(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Device Management</h1>
          <p className="text-gray-500">View registered devices and revoke compromised ones.</p>
        </div>
        <Button variant="secondary" onClick={() => void loadDevices(false)} loading={refreshing}>
          Refresh
        </Button>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-200">
                <th className="text-left py-3 px-2 text-sm font-medium text-gray-500">Device</th>
                <th className="text-left py-3 px-2 text-sm font-medium text-gray-500">Assigned User</th>
                <th className="text-left py-3 px-2 text-sm font-medium text-gray-500">Last Seen</th>
                <th className="text-center py-3 px-2 text-sm font-medium text-gray-500">Status</th>
                <th className="text-right py-3 px-2 text-sm font-medium text-gray-500">Action</th>
              </tr>
            </thead>
            <tbody>
              {devices.map((device) => (
                <tr key={device.device_id} className="border-b border-gray-100">
                  <td className="py-3 px-2">
                    <p className="font-medium text-gray-900">{device.device_name || 'Unnamed device'}</p>
                    <p className="text-xs text-gray-500 break-all">{device.device_id}</p>
                    {device.device_id === currentDeviceId && (
                      <span className="mt-1 inline-block rounded-full bg-primary-50 text-primary-700 text-xs px-2 py-0.5">
                        Current Device
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-2 text-gray-700">{device.user_name || '-'}</td>
                  <td className="py-3 px-2 text-gray-700">
                    {device.last_seen_at ? new Date(device.last_seen_at).toLocaleString() : '-'}
                  </td>
                  <td className="py-3 px-2 text-center">
                    <span className={`rounded-full px-2 py-1 text-xs font-semibold ${device.is_revoked ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                      {device.is_revoked ? 'Revoked' : 'Active'}
                    </span>
                  </td>
                  <td className="py-3 px-2 text-right">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={device.is_revoked}
                      loading={workingId === device.device_id}
                      onClick={() => void revokeDevice(device)}
                    >
                      Revoke
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {devices.length === 0 && <p className="text-sm text-gray-500 py-4">No devices found.</p>}
      </Card>
    </div>
  )
}

