import {useEffect, useRef, useState} from 'react';
import {ExpoSpeechRecognitionModule, useSpeechRecognitionEvent} from 'expo-speech-recognition';
import {normalizeVoiceQuery} from './normalizeVoiceQuery';
import {showAlert} from './platform-alert';

export function useVoiceSearch(onResult: (query: string) => void, active = true, lang = 'en-IN') {
  const [listening, setListening] = useState(false);
  const session = useRef<{started: boolean; stopping: boolean; submitted: boolean} | null>(null);
  const available = ExpoSpeechRecognitionModule.isRecognitionAvailable();

  useEffect(() => {
    if (active) setListening(false);
    return () => {
      const previous = session.current;
      session.current = null;
      if (previous?.started) ExpoSpeechRecognitionModule.abort();
    };
  }, [active]);

  useSpeechRecognitionEvent('start', () => {
    if (session.current && !session.current.stopping) setListening(true);
  });
  useSpeechRecognitionEvent('end', () => {
    if (!session.current?.started) return;
    session.current = null;
    setListening(false);
  });
  useSpeechRecognitionEvent('result', event => {
    const current = session.current;
    if (!current?.started || current.submitted || !event.isFinal) return;
    const query = normalizeVoiceQuery(event.results[0]?.transcript ?? '');
    if (!query) return;
    current.submitted = true;
    onResult(query);
  });
  useSpeechRecognitionEvent('error', ({error}) => {
    if (!session.current?.started) return;
    setListening(false);
    if (error === 'no-speech' || error === 'aborted') return;
    showAlert('Voice search', error === 'not-allowed' || error === 'service-not-allowed'
      ? 'Allow microphone and speech recognition access in your settings to use voice search.'
      : 'Could not recognize speech. Try again or type your search.');
  });

  async function toggle() {
    if (!active || !available) return;
    const current = session.current;
    if (current) {
      if (current.started && !current.stopping) {
        current.stopping = true;
        ExpoSpeechRecognitionModule.stop();
      }
      return;
    }

    const next = {started: false, stopping: false, submitted: false};
    session.current = next;
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (session.current !== next) return;
      if (!permission.granted) {
        session.current = null;
        showAlert('Voice search', 'Allow microphone and speech recognition access in your settings to use voice search.');
        return;
      }
      next.started = true;
      // Apply only the final transcript so pauses do not trigger catalogue requests.
      ExpoSpeechRecognitionModule.start({lang, interimResults: false, continuous: false});
    } catch {
      if (session.current !== next) return;
      session.current = null;
      setListening(false);
      showAlert('Voice search', 'Could not start voice search. Try again or type your search.');
    }
  }

  return {available, listening, toggle};
}
