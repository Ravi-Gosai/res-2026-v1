import { Utensils } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FoodType } from '../../shared/types.ts';

export function VegMarker({ foodType, size = 'sm' }: { foodType: FoodType; size?: 'sm' | 'md' }) {
  const isVeg = foodType === 'veg';
  const dim = size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5';
  const borderColor = isVeg ? 'border-emerald-600' : 'border-red-600';
  return (
    <span
      title={isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
      aria-label={isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
      className={`inline-flex items-center justify-center shrink-0 border ${borderColor} rounded-[3px] bg-white ${dim}`}
    >
      {isVeg ? (
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
      ) : (
        <span
          className="w-0 h-0 border-l-[3.5px] border-r-[3.5px] border-b-[6px] border-l-transparent border-r-transparent border-b-red-600"
        />
      )}
    </span>
  );
}

export function DishVisual({
  imageUrl,
  name,
  foodType,
  className = 'w-full h-full',
}: {
  imageUrl: string | null;
  name: string;
  foodType: FoodType;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [imageUrl]);

  if (imageUrl && !failed) {
    return (
      <img
        src={imageUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`object-cover ${className}`}
      />
    );
  }

  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div
      className={`flex flex-col items-center justify-center select-none bg-slate-100 text-slate-600 ${className}`}
    >
      <Utensils className="w-4 h-4 text-slate-400 mb-1" />
      <span className="font-display text-xs font-semibold tracking-wider text-slate-500">
        {initials || 'POS'}
      </span>
    </div>
  );
}
