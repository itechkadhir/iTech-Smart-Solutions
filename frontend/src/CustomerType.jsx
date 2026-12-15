import { Building2, UserRound } from 'lucide-react'

export default function CustomerType({ value, onChange }) {
  return (
    <div className="customer-type" role="group" aria-label="Customer type">
      {['Individual', 'Company'].map(type => {
        const Icon = type === 'Individual' ? UserRound : Building2
        return (
          <button
            key={type}
            type="button"
            aria-pressed={value === type}
            onClick={() => onChange(type)}
          >
            <Icon size={17} aria-hidden="true" />
            {type}
          </button>
        )
      })}
    </div>
  )
}
