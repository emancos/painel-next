'use client'

import { useState, useEffect, useRef } from 'react'
import {
  Bell,
  BellOff,
  Volume2,
  VolumeX,
  Play,
  Sliders,
  Sparkles,
  Laptop,
  Check,
  X,
  Clock,
  Layout,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react'
import {
  attendantNotificationManager,
  AttendantNotificationSettings,
  SoundType,
  ToastPosition,
} from '@/lib/attendantNotifications'

interface Props {
  eligibleServicesCount?: number
  onTestPopup?: () => void
}

const DURATION_OPTIONS = [
  { value: 4, label: '4s' },
  { value: 6, label: '6s' },
  { value: 10, label: '10s' },
  { value: 15, label: '15s' },
  { value: 0, label: 'Fixo' },
]

const POSITION_OPTIONS: Array<{ value: ToastPosition; label: string }> = [
  { value: 'top-right', label: 'Topo Direito' },
  { value: 'top-center', label: 'Topo Centro' },
  { value: 'bottom-right', label: 'Rodapé Direito' },
  { value: 'bottom-left', label: 'Rodapé Esquerdo' },
]

export function AttendantNotificationControls({ eligibleServicesCount = 0, onTestPopup }: Props) {
  const [isOpen, setIsOpen] = useState(false)
  const [settings, setSettings] = useState<AttendantNotificationSettings>(() =>
    attendantNotificationManager.getSettings()
  )
  const [isAudioReady, setIsAudioReady] = useState(false)
  const [desktopPermission, setDesktopPermission] = useState<NotificationPermission | 'unsupported'>('default')
  const [justTested, setJustTested] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // Sincroniza configurações iniciais
    setSettings(attendantNotificationManager.getSettings())
    setDesktopPermission(attendantNotificationManager.getNotificationPermission())

    // Observa o estado do áudio no navegador (Autoplay)
    const unsubscribeAudio = attendantNotificationManager.onAudioStateChange((ready) => {
      setIsAudioReady(ready)
    })

    // Fecha ao clicar fora
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)

    return () => {
      unsubscribeAudio()
      document.removeEventListener('mousedown', handleOutsideClick)
    }
  }, [])

  const updateSetting = (patch: Partial<AttendantNotificationSettings>) => {
    const updated = attendantNotificationManager.saveSettings(patch)
    setSettings(updated)
    return updated
  }

  const handleToggleSound = () => {
    const next = !settings.soundEnabled
    updateSetting({ soundEnabled: next })
    if (next) {
      attendantNotificationManager.unlockAudio()
    }
  }

  const handleTogglePopup = () => {
    updateSetting({ popupEnabled: !settings.popupEnabled })
  }

  const handleToggleDesktop = async () => {
    const next = !settings.desktopEnabled
    updateSetting({ desktopEnabled: next })
    if (next && desktopPermission === 'default') {
      const res = await attendantNotificationManager.requestNotificationPermission()
      setDesktopPermission(res)
    }
  }

  const handleToggleFilterServices = () => {
    updateSetting({ notifyOnlyEligibleServices: !settings.notifyOnlyEligibleServices })
  }

  const handleTogglePriorityOnly = () => {
    updateSetting({ notifyOnlyPriorityOrUrgent: !settings.notifyOnlyPriorityOrUrgent })
  }

  const handleToggleUrgentSound = () => {
    updateSetting({ urgentSoundDistinct: !settings.urgentSoundDistinct })
  }

  const handleChangeSoundType = (soundType: SoundType) => {
    const updated = updateSetting({ soundType })
    attendantNotificationManager.playTestSound(soundType, updated.volume)
  }

  const handleChangeVolume = (volume: number) => {
    updateSetting({ volume })
  }

  const handleChangeDuration = (toastDurationSeconds: number) => {
    updateSetting({ toastDurationSeconds })
  }

  const handleChangePosition = (toastPosition: ToastPosition) => {
    updateSetting({ toastPosition })
  }

  const handleTestAlert = async () => {
    setJustTested(true)
    if (settings.soundEnabled) {
      attendantNotificationManager.playTestSound(settings.soundType, settings.volume)
    }
    if (settings.popupEnabled && onTestPopup) {
      onTestPopup()
    }
    if (settings.desktopEnabled) {
      let currentPerm = attendantNotificationManager.getNotificationPermission()
      if (currentPerm === 'default') {
        currentPerm = await attendantNotificationManager.requestNotificationPermission()
      }
      setDesktopPermission(currentPerm)
      if (currentPerm === 'granted') {
        await attendantNotificationManager.showDesktopNotification({
          ticketId: `test-${Date.now()}`,
          formattedTicket: 'P001',
          serviceId: 'test-service',
          serviceName: 'Atendimento Geral (Teste)',
          priorityId: 2,
          priorityName: 'Prioritário',
          priorityColor: '#F59E0B',
          customerName: 'Exemplo de Alerta',
        })
      }
    }
    setTimeout(() => setJustTested(false), 1200)
  }

  const handleResetSettings = () => {
    const defaults = attendantNotificationManager.resetSettings()
    setSettings(defaults)
  }

  const handleRequestDesktopPermission = async () => {
    const res = await attendantNotificationManager.requestNotificationPermission()
    setDesktopPermission(res)
  }

  const handleUnlockAudioDirectly = async () => {
    await attendantNotificationManager.unlockAudio()
    setIsAudioReady(attendantNotificationManager.isAudioReady())
    attendantNotificationManager.playTestSound(settings.soundType, settings.volume)
  }

  const hasAnyAlertActive = settings.soundEnabled || settings.popupEnabled || settings.desktopEnabled

  return (
    <div className="relative inline-block z-40" ref={dropdownRef}>
      {/* Botão Gatilho no Cabeçalho */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        className={`h-11 px-3.5 rounded-2xl border transition-all flex items-center space-x-2 text-xs font-bold shadow-xs active:scale-95 cursor-pointer ${
          hasAnyAlertActive
            ? 'bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-800 dark:text-cyan-300 border-cyan-500/35'
            : 'bg-slate-100 dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white'
        }`}
        title="Configurações de Notificação Sonora e Visual ao Emitir Senha"
      >
        <div className="relative">
          {hasAnyAlertActive ? (
            <Bell className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          ) : (
            <BellOff className="w-4 h-4 text-slate-400" />
          )}

          {/* Indicador de Status do Som */}
          {settings.soundEnabled && (
            <span
              className={`absolute -top-1 -right-1 w-2 h-2 rounded-full ${
                isAudioReady ? 'bg-emerald-500' : 'bg-amber-400 animate-pulse'
              }`}
            />
          )}
        </div>

        <span className="hidden sm:inline">
          {hasAnyAlertActive ? 'Alertas Ativos' : 'Alertas Silenciados'}
        </span>
      </button>

      {/* Popover de Configurações */}
      {isOpen && (
        <>
          {/* Backdrop escuro no mobile para fechamento ao toque fora */}
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-xs z-[90] sm:hidden animate-fade-in"
            onClick={() => setIsOpen(false)}
          />

          <div
            role="dialog"
            aria-label="Configurações de Alertas"
            className="fixed inset-x-3 top-20 sm:absolute sm:inset-x-auto sm:top-full sm:mt-2 sm:right-0 sm:left-auto w-auto sm:w-[400px] max-w-md sm:max-w-none mx-auto sm:mx-0 max-h-[82vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#0f172a] border border-slate-200 dark:border-slate-800 p-5 shadow-2xl z-[100] ring-1 ring-black/5 dark:ring-white/10 animate-scale-in text-slate-900 dark:text-slate-100 space-y-3.5"
          >
            {/* Cabeçalho */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 gap-2">
              <div className="flex items-center space-x-2 min-w-0">
                <div className="p-2 rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 shrink-0">
                  <Sliders className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-sm font-black text-slate-900 dark:text-white truncate">Alertas de Novas Senhas</h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Som, popup na tela e tempo de exibição
                    {eligibleServicesCount > 0 ? ` • ${eligibleServicesCount} serviço(s)` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleTestAlert}
                  disabled={justTested}
                  className="px-2.5 py-1 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center space-x-1.5 transition-all cursor-pointer shadow-xs"
                  title="Testar alerta sonoro e popup agora"
                >
                  <Play className="w-3 h-3 text-cyan-500 fill-cyan-500" />
                  <span>{justTested ? 'Testando...' : 'Testar'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="p-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  title="Fechar configurações de alertas"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Banner de Estado do Autoplay do Navegador */}
            {!isAudioReady && settings.soundEnabled && (
              <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800/60 flex items-start justify-between gap-2.5 animate-pulse">
                <div className="space-y-0.5">
                  <span className="text-xs font-bold text-amber-900 dark:text-amber-300 block">
                    Autoplay Pendente no Navegador
                  </span>
                  <p className="text-[11px] text-amber-800 dark:text-amber-400/90 leading-tight">
                    Clique no botão ao lado ou em qualquer ponto da tela para liberar o áudio automaticamente.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleUnlockAudioDirectly}
                  className="px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] shrink-0 shadow-xs cursor-pointer transition-all"
                >
                  Ativar Som
                </button>
              </div>
            )}

            {/* 1. Alerta Sonoro */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className={`p-2 rounded-xl ${settings.soundEnabled ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400' : 'bg-slate-200 dark:bg-slate-800 text-slate-400'}`}>
                  {settings.soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </div>
                <div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white block">Alerta Sonoro (Bip/Chime)</span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">Toca áudio sintetizado ao emitir senha</span>
                </div>
              </div>

              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={settings.soundEnabled}
                  onChange={handleToggleSound}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-300 dark:bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-cyan-500"></div>
              </label>
            </div>

            {/* Opções de Som, Volume e Urgência */}
            {settings.soundEnabled && (
              <div className="space-y-3 p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800/80 animate-fade-in">
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 block mb-1.5">
                    Estilo do Som
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { id: 'chime', label: 'Chime' },
                      { id: 'bell', label: 'Ding-Dong' },
                      { id: 'soft', label: 'Suave' },
                    ].map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => handleChangeSoundType(s.id as SoundType)}
                        className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          settings.soundType === s.id
                            ? 'bg-cyan-500 text-white shadow-xs font-black'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-cyan-400'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                    <span>Volume do Alerta</span>
                    <span className="font-mono text-cyan-600 dark:text-cyan-400">{Math.round(settings.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Volume do Alerta"
                    min="0.1"
                    max="1.0"
                    step="0.05"
                    value={settings.volume}
                    onChange={(e) => handleChangeVolume(parseFloat(e.target.value))}
                    className="w-full accent-cyan-500 h-1.5 bg-slate-200 dark:bg-slate-800 rounded-lg cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-200/80 dark:border-slate-800/80 gap-2">
                  <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Toque diferenciado para Urgência (80+ / PCD)
                  </span>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={settings.urgentSoundDistinct}
                      onChange={handleToggleUrgentSound}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-slate-300 dark:bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-rose-500"></div>
                  </label>
                </div>
              </div>
            )}

            {/* 2. Popup Visual na Tela (Toast) */}
            <div className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className={`p-2 rounded-xl ${settings.popupEnabled ? 'bg-purple-500/15 text-purple-600 dark:text-purple-400' : 'bg-slate-200 dark:bg-slate-800 text-slate-400'}`}>
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white block">Popup Visual na Tela (Toast)</span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">Card flutuante com atalho rápido &quot;Chamar&quot;</span>
                </div>
              </div>

              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={settings.popupEnabled}
                  onChange={handleTogglePopup}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-300 dark:bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-500"></div>
              </label>
            </div>

            {/* Opções de Tempo de Exibição e Posição do Popup */}
            {settings.popupEnabled && (
              <div className="space-y-3 p-3.5 rounded-2xl bg-slate-50/70 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800/80 animate-fade-in">
                <div>
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1.5">
                    <span className="flex items-center gap-1 uppercase tracking-wider">
                      <Clock className="w-3.5 h-3.5 text-purple-500" />
                      Tempo de Exibição
                    </span>
                    <span className="font-mono text-purple-600 dark:text-purple-400">
                      {settings.toastDurationSeconds === 0 ? 'Fixo' : `${settings.toastDurationSeconds}s`}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {DURATION_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleChangeDuration(opt.value)}
                        className={`py-1.5 px-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                          settings.toastDurationSeconds === opt.value
                            ? 'bg-purple-500 text-white shadow-xs font-black'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-purple-400'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                    <Layout className="w-3.5 h-3.5 text-purple-500" />
                    <span>Posição do Popup</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {POSITION_OPTIONS.map((pos) => (
                      <button
                        key={pos.value}
                        type="button"
                        onClick={() => handleChangePosition(pos.value)}
                        className={`py-1.5 px-2 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                          settings.toastPosition === pos.value
                            ? 'bg-purple-500 text-white shadow-xs font-black'
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-purple-400'
                        }`}
                      >
                        {pos.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 3. Notificação Desktop (Windows & Linux) */}
            <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center space-x-2 min-w-0">
                  <Laptop className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate">Notificações no Windows &amp; Linux</span>
                </div>

                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={settings.desktopEnabled}
                    onChange={handleToggleDesktop}
                    className="sr-only peer"
                  />
                  <div className="w-10 h-5 bg-slate-300 dark:bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-cyan-500"></div>
                </label>
              </div>

              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                  Avisa mesmo com o navegador minimizado ou em outra aba.
                </p>

                {desktopPermission === 'granted' ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 font-bold flex items-center gap-1 shrink-0">
                    <Check className="w-3 h-3" /> Habilitado
                  </span>
                ) : desktopPermission === 'denied' ? (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300 font-bold shrink-0">
                    Bloqueado
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleRequestDesktopPermission}
                    className="px-2.5 py-1 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-white font-bold text-[10px] shadow-xs cursor-pointer transition-all shrink-0"
                  >
                    Permitir
                  </button>
                )}
              </div>
            </div>

            {/* 4. Filtro de Posto, Sala e Serviços */}
            <div className="flex items-start justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 gap-3">
              <div className="space-y-0.5">
                <span className="text-xs font-bold text-slate-900 dark:text-white block">
                  Isolar Alertas por Posto / Sala
                </span>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                  {settings.notifyOnlyEligibleServices
                    ? 'Tocando apenas senhas da sua sala e serviços elegíveis.'
                    : 'Tocando para qualquer nova senha emitida na unidade.'}
                </p>
              </div>

              <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                <input
                  type="checkbox"
                  checked={settings.notifyOnlyEligibleServices}
                  onChange={handleToggleFilterServices}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-300 dark:bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500"></div>
              </label>
            </div>

            {/* 5. Filtro Apenas Prioritárias e Urgentes */}
            <div className="flex items-start justify-between p-3 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 gap-3">
              <div className="flex items-start space-x-2.5">
                <div className={`p-1.5 rounded-xl mt-0.5 ${settings.notifyOnlyPriorityOrUrgent ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-slate-200 dark:bg-slate-800 text-slate-400'}`}>
                  <AlertTriangle className="w-3.5 h-3.5" />
                </div>
                <div className="space-y-0.5">
                  <span className="text-xs font-bold text-slate-900 dark:text-white block">
                    Apenas Prioritárias e Urgentes
                  </span>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">
                    Silencia alertas de senhas normais (convencionais).
                  </p>
                </div>
              </div>

              <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                <input
                  type="checkbox"
                  checked={settings.notifyOnlyPriorityOrUrgent}
                  onChange={handleTogglePriorityOnly}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-300 dark:bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-500"></div>
              </label>
            </div>

            {/* Rodapé */}
            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleResetSettings}
                className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white flex items-center gap-1 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Restaurar padrões</span>
              </button>
              <span className="text-[10px] text-slate-400 dark:text-slate-500">Salvo automaticamente</span>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
