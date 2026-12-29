'use client'

import { useState } from 'react'
import { Eye, EyeOff, Lock, Mail, ShieldCheck } from 'lucide-react'
import { useAuth } from '@/contexts/auth-context'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function SellerAccountCredentialsCard() {
  const { seller, changeSellerCredentials } = useAuth()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrentPassword, setShowCurrentPassword] = useState(false)
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setErrorMessage('')
    setSuccessMessage('')

    const trimmedCurrentPassword = currentPassword.trim()
    const trimmedNewEmail = newEmail.trim()
    const trimmedNewPassword = newPassword.trim()
    const trimmedConfirmPassword = confirmPassword.trim()

    if (!trimmedCurrentPassword) {
      setErrorMessage('Ingresa tu contraseña actual para confirmar el cambio.')
      return
    }

    if (!trimmedNewEmail && !trimmedNewPassword) {
      setErrorMessage('Completa un nuevo correo o una nueva contraseña.')
      return
    }

    if (trimmedNewPassword && trimmedNewPassword !== trimmedConfirmPassword) {
      setErrorMessage('La confirmación de la nueva contraseña no coincide.')
      return
    }

    setIsSubmitting(true)
    try {
      const result = await changeSellerCredentials({
        currentPassword: trimmedCurrentPassword,
        newEmail: trimmedNewEmail || undefined,
        newPassword: trimmedNewPassword || undefined,
      })

      if (!result.success) {
        setErrorMessage(result.message)
        return
      }

      setSuccessMessage(result.message)
      setCurrentPassword('')
      setNewEmail('')
      setNewPassword('')
      setConfirmPassword('')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5" />
          Seguridad de la cuenta
        </CardTitle>
        <CardDescription>
          Tu marca, productos y pedidos siguen ligados a la misma cuenta. Aquí solo cambias tus datos de acceso.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-5">
          {errorMessage && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {errorMessage}
            </div>
          )}

          {successMessage && (
            <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">
              {successMessage}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="seller-current-email" className="flex items-center gap-2">
              <Mail className="h-4 w-4" />
              Correo actual
            </Label>
            <Input
              id="seller-current-email"
              value={seller?.email ?? ''}
              disabled
              className="bg-muted/40"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="seller-new-email">Nuevo correo</Label>
              <Input
                id="seller-new-email"
                type="email"
                placeholder="nuevo-correo@ejemplo.com"
                value={newEmail}
                onChange={(event) => setNewEmail(event.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="seller-current-password" className="flex items-center gap-2">
                <Lock className="h-4 w-4" />
                Contraseña actual
              </Label>
              <div className="relative">
                <Input
                  id="seller-current-password"
                  type={showCurrentPassword ? 'text' : 'password'}
                  placeholder="Tu contraseña actual"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  className="pr-10"
                  autoComplete="current-password"
                  required
                />
                <button type="button" onClick={() => setShowCurrentPassword((visible) => !visible)}
                  aria-label={showCurrentPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showCurrentPassword}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  {showCurrentPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="seller-new-password">Nueva contraseña</Label>
              <div className="relative">
                <Input
                  id="seller-new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  placeholder="Mínimo 8 caracteres"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  className="pr-10"
                  autoComplete="new-password"
                />
                <button type="button" onClick={() => setShowNewPassword((visible) => !visible)}
                  aria-label={showNewPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showNewPassword}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  {showNewPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="seller-confirm-password">Confirmar nueva contraseña</Label>
              <div className="relative">
                <Input
                  id="seller-confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  placeholder="Repite la nueva contraseña"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  className="pr-10"
                  autoComplete="new-password"
                />
                <button type="button" onClick={() => setShowConfirmPassword((visible) => !visible)}
                  aria-label={showConfirmPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showConfirmPassword}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                  {showConfirmPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            Si cambias el correo, tu sesión seguirá vinculada a la misma cuenta de vendedor y podrás entrar con el nuevo email.
          </p>

          <Button
            type="submit"
            disabled={isSubmitting || !seller}
            className="w-full md:w-auto"
          >
            {isSubmitting ? 'Guardando cambios...' : 'Actualizar acceso'}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
