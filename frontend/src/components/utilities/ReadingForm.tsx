import { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import { X, Loader2, Camera, Trash2, Image as ImageIcon } from 'lucide-react';
import { useToast } from '../../hooks/useToast';
import { parseLocalizedNumber } from '../../lib/localized-number';

function formatDE(value: number): string {
  return value.toLocaleString('de-DE');
}

interface Meter {
  id: string;
  type: string;
  name: string;
  unit: string;
}

interface MeterReading {
  id: string;
  meterId: string;
  readingDate: string;
  value: number;
  photoPath: string | null;
  notes: string | null;
}

interface ReadingFormProps {
  reading?: MeterReading | null;
  meters: Meter[];
  selectedMeterId?: string;
  onClose: () => void;
  onSave: () => void;
}

async function uploadPhoto(readingId: string, file: File): Promise<string> {
  const formData = new FormData();
  formData.append('file', file);
  const res = await axios.post(`/api/utilities/readings/${readingId}/photo`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data.photoPath;
}

export function ReadingForm({ reading, meters, selectedMeterId, onClose, onSave }: ReadingFormProps) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(reading?.photoPath || null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const [formData, setFormData] = useState({
    meterId: reading?.meterId || selectedMeterId || (meters[0]?.id || ''),
    readingDate: reading?.readingDate?.split('T')[0] || new Date().toISOString().split('T')[0],
    value: reading?.value || 0,
    notes: reading?.notes || '',
  });
  const isNew = !reading;
  const [valueDisplay, setValueDisplay] = useState(() => isNew ? '' : formatDE(reading?.value || 0));
  const [valueFocused, setValueFocused] = useState(false);

  // All readings of the selected meter, to show the previous reading and a
  // live consumption preview while typing
  const [meterReadings, setMeterReadings] = useState<{ id: string; readingDate: string; value: number }[]>([]);

  useEffect(() => {
    if (!formData.meterId) {
      setMeterReadings([]);
      return;
    }
    let cancelled = false;
    axios
      .get<{ id: string; readingDate: string; value: number }[]>(`/api/utilities/meters/${formData.meterId}/readings`)
      .then((res) => { if (!cancelled) setMeterReadings(res.data); })
      .catch(() => { if (!cancelled) setMeterReadings([]); });
    return () => { cancelled = true; };
  }, [formData.meterId]);

  const previousReading = useMemo(() => {
    const before = meterReadings
      .filter((r) => r.id !== reading?.id && r.readingDate.split('T')[0] < formData.readingDate)
      .sort((a, b) => a.readingDate.localeCompare(b.readingDate));
    return before.length > 0 ? before[before.length - 1] : null;
  }, [meterReadings, formData.readingDate, reading?.id]);

  const currentValue = valueFocused ? parseLocalizedNumber(valueDisplay) : formData.value;
  const liveConsumption = previousReading && currentValue !== null && currentValue > 0
    ? Math.round((currentValue - previousReading.value) * 100) / 100
    : null;

  // Clean up object URL on unmount
  useEffect(() => {
    return () => {
      if (photoPreview && photoPreview.startsWith('blob:')) {
        URL.revokeObjectURL(photoPreview);
      }
    };
  }, [photoPreview]);

  const selectedMeter = meters.find(m => m.id === formData.meterId);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Revoke old preview if it was an object URL
    if (photoPreview && photoPreview.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreview);
    }

    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));

    // In edit mode, upload immediately since we have the reading ID
    if (reading) {
      try {
        await uploadPhoto(reading.id, file);
        toast.success('Foto hochgeladen');
        onSave();
      } catch {
        toast.error('Fehler beim Hochladen des Fotos');
      }
    }
  };

  const handleRemovePhoto = () => {
    if (photoPreview && photoPreview.startsWith('blob:')) {
      URL.revokeObjectURL(photoPreview);
    }
    setPhotoFile(null);
    setPhotoPreview(null);
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (galleryInputRef.current) galleryInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    const parsedValue = parseLocalizedNumber(valueDisplay);

    if (!formData.meterId) {
      toast.error('Bitte wählen Sie einen Zähler aus');
      return;
    }

    if (parsedValue === null || parsedValue < 0) {
      toast.error('Bitte geben Sie einen gültigen Zählerstand ein');
      return;
    }

    setLoading(true);
    try {
      const payload = {
        meterId: formData.meterId,
        readingDate: formData.readingDate,
        value: parsedValue,
        notes: formData.notes.trim() || null,
      };

      if (reading) {
        // Edit mode
        await axios.put(`/api/utilities/readings/${reading.id}`, {
          readingDate: payload.readingDate,
          value: payload.value,
          notes: payload.notes,
        });
        toast.success('Ablesung aktualisiert');
      } else {
        // Create mode
        const res = await axios.post('/api/utilities/readings', payload);
        const newReadingId = res.data.id;

        // Upload photo if selected
        if (photoFile && newReadingId) {
          try {
            await uploadPhoto(newReadingId, photoFile);
          } catch {
            toast.error('Ablesung erstellt, aber Foto-Upload fehlgeschlagen');
          }
        }

        toast.success('Ablesung erstellt');
      }

      onSave();
      onClose();
    } catch (err: unknown) {
      console.error('Failed to save reading:', err);

      if (axios.isAxiosError(err) && err.response?.status === 400 && err.response?.data?.error) {
        const errorMessage = err.response.data.message || err.response.data.error;
        setValidationError(errorMessage);
        toast.error('Ungültige Ablesung');
      } else {
        toast.error('Fehler beim Speichern');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl max-w-md w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            {reading ? 'Ablesung bearbeiten' : 'Neue Ablesung'}
          </h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition"
            type="button"
          >
            <X size={20} className="text-gray-500 dark:text-gray-400" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Meter Selection */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Zähler *
            </label>
            <select
              value={formData.meterId}
              onChange={(e) => setFormData({ ...formData, meterId: e.target.value })}
              disabled={!!reading}
              className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white disabled:opacity-50 disabled:cursor-not-allowed focus:ring-2 focus:ring-indigo-500 dark:focus:ring-indigo-400 focus:border-transparent"
              required
            >
              {meters.map(meter => (
                <option key={meter.id} value={meter.id}>
                  {meter.name} ({meter.type})
                </option>
              ))}
            </select>
            {reading && (
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Der Zähler kann nach dem Erstellen nicht mehr geändert werden
              </p>
            )}
          </div>

          {/* Date */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Datum *
            </label>
            <input
              type="date"
              value={formData.readingDate}
              onChange={(e) => setFormData({ ...formData, readingDate: e.target.value })}
              className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500 dark:focus:ring-indigo-400 focus:border-transparent"
              required
            />
          </div>

          {/* Value */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Zählerstand *
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={valueFocused ? valueDisplay : (isNew && formData.value === 0 ? '' : formatDE(formData.value))}
              onFocus={() => {
                setValueFocused(true);
                setValueDisplay(formData.value === 0 && isNew ? '' : String(formData.value));
              }}
              onBlur={() => {
                const parsed = parseLocalizedNumber(valueDisplay);
                if (parsed === null) {
                  setValidationError('Bitte geben Sie einen gültigen Zählerstand ein');
                  setValueFocused(false);
                  return;
                }
                setFormData({ ...formData, value: parsed });
                setValueDisplay(formatDE(parsed));
                setValueFocused(false);
              }}
              onChange={(e) => {
                setValueDisplay(e.target.value);
                setValidationError(null);
              }}
              placeholder={selectedMeter ? `Wert in ${selectedMeter.unit}` : 'Wert'}
              className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:ring-2 focus:ring-indigo-500 dark:focus:ring-indigo-400 focus:border-transparent"
              required
            />
            {validationError && (
              <p className="mt-2 text-sm text-red-600 dark:text-red-400 flex items-start gap-2">
                <span className="font-medium">⚠</span>
                <span>{validationError}</span>
              </p>
            )}
            {previousReading && !validationError && (
              liveConsumption !== null && liveConsumption < 0 ? (
                <p className="mt-2 text-sm text-red-600 dark:text-red-400">
                  ⚠ Liegt unter der letzten Ablesung ({formatDE(previousReading.value)} {selectedMeter?.unit} am{' '}
                  {new Date(previousReading.readingDate).toLocaleDateString('de-DE')})
                </p>
              ) : (
                <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                  Letzte Ablesung: {formatDE(previousReading.value)} {selectedMeter?.unit} am{' '}
                  {new Date(previousReading.readingDate).toLocaleDateString('de-DE')}
                  {liveConsumption !== null && liveConsumption > 0 && (
                    <span className="font-medium text-green-600 dark:text-green-400">
                      {' '}· Verbrauch: +{formatDE(liveConsumption)} {selectedMeter?.unit}
                    </span>
                  )}
                </p>
              )
            )}
          </div>

          {/* Notes */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Notizen
            </label>
            <textarea
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              placeholder="Optionale Notizen..."
              rows={3}
              className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:ring-2 focus:ring-indigo-500 dark:focus:ring-indigo-400 focus:border-transparent resize-none"
            />
          </div>

          {/* Photo Upload */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Foto
            </label>
            {photoPreview ? (
              <div className="relative inline-block">
                <img
                  src={photoPreview}
                  alt="Vorschau"
                  className="w-24 h-24 object-cover rounded-lg border border-gray-200 dark:border-gray-600"
                />
                <button
                  type="button"
                  onClick={handleRemovePhoto}
                  className="absolute -top-2 -right-2 p-1 bg-red-500 hover:bg-red-600 text-white rounded-full shadow transition"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex items-center gap-2 px-4 py-2 border border-dashed border-gray-300 dark:border-gray-600 rounded-lg text-sm text-gray-600 dark:text-gray-400 hover:border-indigo-400 hover:text-indigo-500 dark:hover:border-indigo-500 dark:hover:text-indigo-400 transition"
                >
                  <Camera size={16} />
                  Foto aufnehmen
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex items-center gap-1.5 text-sm text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  <ImageIcon size={14} />
                  aus Galerie
                </button>
              </div>
            )}
            {/* capture="environment" opens the phone camera directly; on desktop it falls back to the file dialog */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              onChange={handlePhotoSelect}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handlePhotoSelect}
              className="hidden"
            />
            {photoPreview && (
              <div className="mt-2 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Neu aufnehmen
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  aus Galerie wählen
                </button>
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="flex gap-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition font-medium"
            >
              Abbrechen
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-700 dark:hover:bg-indigo-600 text-white rounded-lg transition font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading && <Loader2 size={16} className="animate-spin" />}
              {reading ? 'Aktualisieren' : 'Erstellen'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
