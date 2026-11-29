import { Link } from 'react-router-dom'
import { Layers3, Smartphone } from 'lucide-react'
import * as Dialog from '@radix-ui/react-dialog'
import '../plan/plan.css'

export function SettingsPage() {
  return (
    <div className="page-enter">
      <PageTitle
        eyebrow="Make yourself at home"
        title="A little peace of mind."
        description="Your application, your data, your device."
      />
      <div className="settings-grid">
        <section className="card">
          <span className="card-icon">
            <Smartphone size={24} />
          </span>
          <h2 className="section-heading">On the screen that suits you.</h2>
          <p className="muted">
            Muscle Memory works in a browser on desktop, tablet, and mobile. You can also install
            the production application where your browser supports it.
          </p>
          <ol className="installation-steps">
            <li>
              <strong>Desktop:</strong> use your browser’s Install application action, when offered.
            </li>
            <li>
              <strong>Android:</strong> open the browser menu and choose Install app or Add to Home
              screen.
            </li>
            <li>
              <strong>iPhone or iPad:</strong> in Safari, tap Share, then Add to Home Screen.
            </li>
          </ol>
          <p className="subtle-caption">
            Installation and offline application assets require a production build served over
            HTTPS. Local development uses the browser.
          </p>
        </section>
        <section className="card">
          <h2 className="section-heading">Private by design.</h2>
          <p className="muted">
            Your exercises, routines, splits, and preferences belong to your account. Database rules
            enforce account isolation.
          </p>
          <p className="muted">
            Browser storage can be cleared by your device. A local save is only confirmed in the
            cloud after synchronization.
          </p>
          <Dialog.Root>
            <Dialog.Trigger asChild>
              <button className="btn btn-secondary">About this release</button>
            </Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Overlay className="dialog-overlay" />
              <Dialog.Content className="dialog-content">
                <Dialog.Title>Your training setup, ready.</Dialog.Title>
                <Dialog.Description>
                  Build routines and splits, log your actual sets, resume an interrupted workout,
                  and review saved sessions. Adaptive recommendations use your available time,
                  equipment, recent training and recovery inputs. Progress shows saved workout
                  consistency, training volume, strength trends and records. Complete data export
                  and account deletion are coming later.
                </Dialog.Description>
                <Dialog.Close asChild>
                  <button className="btn btn-primary">Got it</button>
                </Dialog.Close>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        </section>
      </div>
      <Link to="/profile" className="text-link">
        Return to profile
      </Link>
    </div>
  )
}
export function NotFoundPage() {
  return (
    <div className="empty-training">
      <Layers3 size={36} />
      <h1 className="page-heading">A little off track.</h1>
      <p className="muted">This page could not be found.</p>
      <Link className="btn btn-primary" to="/today">
        Back to Today
      </Link>
    </div>
  )
}
function PageTitle({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string
  title: string
  description: string
}) {
  return (
    <div className="page-title-row">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="page-heading">{title}</h1>
        <p className="page-description">{description}</p>
      </div>
    </div>
  )
}
