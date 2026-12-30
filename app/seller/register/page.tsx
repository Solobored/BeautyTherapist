'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { useLanguage } from '@/contexts/language-context'
import { useAuth } from '@/contexts/auth-context'

export default function SellerRegisterPage() {
  const { t } = useLanguage()
  const { registerSeller } = useAuth()
  const router = useRouter()
  
  const [formData, setFormData] = useState({
    brandName: '',
    ownerName: '',
    email: '',
    password: '',
    confirmPassword: '',
    phone: '',
    country: '',
    acceptTerms: false
  })
  
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const passwordsMatch = formData.confirmPassword.length > 0 && formData.password === formData.confirmPassword
  
  const handleInputChange = (field: string, value: string | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }
  
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    
    if (formData.password !== formData.confirmPassword) {
      setError('Las contraseñas no coinciden.')
      return
    }

    if (formData.password.length !== 10) {
      setError('La contraseña debe tener exactamente 10 caracteres.')
      return
    }
    
    if (!formData.acceptTerms) {
      setError('Debes aceptar los términos y condiciones.')
      return
    }
    
    setIsLoading(true)
    
    const result = await registerSeller({
      email: formData.email,
      password: formData.password,
      brandName: formData.brandName,
      ownerName: formData.ownerName,
      phone: formData.phone,
      country: formData.country,
      category: 'both',
    })
    
    if (result.success) {
      router.push('/seller/dashboard')
    } else {
      setError(result.error || 'No se pudo completar el registro. Revisa los datos e inténtalo de nuevo.')
    }
    
    setIsLoading(false)
  }
  
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="text-center mb-8">
          <Link href="/" className="inline-block">
            <span className="font-serif text-2xl font-semibold tracking-tight text-foreground">
              Beauty & Therapy
            </span>
          </Link>
          <p className="text-sm text-muted-foreground mt-2">Seller Portal</p>
        </div>
        
        {/* Register Form */}
        <div className="bg-card rounded-2xl p-8 border border-border/50 shadow-sm">
          <h1 className="font-serif text-2xl font-semibold text-center mb-6">{t('seller.register')}</h1>
          
          {error && (
            <div role="alert" aria-live="polite" className="bg-destructive/10 text-destructive text-sm p-3 rounded-lg mb-6">
              {error}
            </div>
          )}
          
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="brandName">{t('seller.brandName')}</Label>
              <Input
                id="brandName"
                value={formData.brandName}
                onChange={(e) => handleInputChange('brandName', e.target.value)}
                required
                className="mt-1"
                placeholder="Your Brand Name"
              />
            </div>
            
            <div>
              <Label htmlFor="ownerName">{t('seller.ownerName')}</Label>
              <Input
                id="ownerName"
                value={formData.ownerName}
                onChange={(e) => handleInputChange('ownerName', e.target.value)}
                required
                className="mt-1"
                placeholder="John Doe"
              />
            </div>
            
            <div>
              <Label htmlFor="email">{t('seller.email')}</Label>
              <Input
                id="email"
                type="email"
                value={formData.email}
                onChange={(e) => handleInputChange('email', e.target.value)}
                required
                className="mt-1"
                placeholder="you@example.com"
              />
            </div>
            
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="password">{t('seller.password')}</Label>
                <div className="relative mt-1">
                  <Input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    value={formData.password}
                    onChange={(e) => handleInputChange('password', e.target.value)}
                    required
                    className="pr-10"
                    minLength={10}
                    maxLength={10}
                    inputMode="text"
                    aria-describedby="seller-password-hint"
                    autoComplete="new-password"
                    placeholder="Exactamente 10 caracteres"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    onMouseDown={(event) => event.preventDefault()}
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    aria-pressed={showPassword}
                    className="absolute right-1 top-1/2 z-10 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded bg-card text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                <p id="seller-password-hint" className="mt-1 text-xs text-muted-foreground">Usa exactamente 10 caracteres.</p>
              </div>
              <div>
                <Label htmlFor="confirmPassword">{t('seller.confirmPassword')}</Label>
                <div className="relative mt-1">
                  <Input
                    id="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={formData.confirmPassword}
                    onChange={(e) => handleInputChange('confirmPassword', e.target.value)}
                    required
                    className="pr-10"
                    minLength={10}
                    maxLength={10}
                    autoComplete="new-password"
                    placeholder="Repite tu contraseña"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((visible) => !visible)}
                    onMouseDown={(event) => event.preventDefault()}
                    aria-label={showConfirmPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    aria-pressed={showConfirmPassword}
                    className="absolute right-1 top-1/2 z-10 flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded bg-card text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showConfirmPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                {formData.confirmPassword.length > 0 && (
                  <p role="status" className={passwordsMatch ? 'mt-1 text-xs text-green-600' : 'mt-1 text-xs text-destructive'}>
                    {passwordsMatch ? 'Las contraseñas coinciden.' : 'Las contraseñas no coinciden.'}
                  </p>
                )}
              </div>
            </div>
            
            <div>
              <Label htmlFor="phone">{t('seller.phone')}</Label>
              <Input
                id="phone"
                type="tel"
                value={formData.phone}
                onChange={(e) => handleInputChange('phone', e.target.value)}
                required
                className="mt-1"
                placeholder="+1 555 123 4567"
              />
            </div>
            
            <div>
              <Label htmlFor="country">{t('seller.country')}</Label>
              <Input
                id="country"
                value={formData.country}
                onChange={(e) => handleInputChange('country', e.target.value)}
                required
                className="mt-1"
                placeholder="United States"
              />
            </div>
            
            <div className="flex items-start gap-3">
              <Checkbox
                id="seller-terms"
                checked={formData.acceptTerms}
                onCheckedChange={(checked) => handleInputChange('acceptTerms', !!checked)}
                className="mt-0.5 cursor-pointer"
              />
              <Label htmlFor="seller-terms" className="cursor-pointer text-sm text-muted-foreground">
                {t('seller.terms')}
              </Label>
            </div>
            
            <Button 
              type="submit" 
              className="w-full bg-accent hover:bg-accent/90 text-accent-foreground"
              disabled={isLoading || !passwordsMatch || formData.password.length !== 10}
            >
              {isLoading ? t('common.loading') : t('seller.createAccount')}
            </Button>
          </form>
          
          <div className="mt-6 text-center text-sm text-muted-foreground">
            {t('seller.alreadyHaveAccount')}{' '}
            <Link href="/seller/login" className="text-accent hover:underline font-medium">
              {t('seller.login')}
            </Link>
          </div>
        </div>
        
        {/* Back to store */}
        <div className="text-center mt-6">
          <Link href="/" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
            &larr; Back to store
          </Link>
        </div>
      </div>
    </div>
  )
}
