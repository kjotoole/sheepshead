import { Redirect, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { usePageTitle } from '../utils/usePageTitle';

const SAFE_LESSON_ID_RE = /^[a-z0-9-]{1,48}$/i;

export default function TrainingScreen() {
  usePageTitle('Academy | The Sheepshead Fold');
  const params = useLocalSearchParams<{ lesson?: string }>();
  const rawLesson = typeof params.lesson === 'string' ? params.lesson : '';
  const safeLesson = SAFE_LESSON_ID_RE.test(rawLesson) ? rawLesson : '';

  return (
    <Redirect
      href={
        safeLesson
          ? `/play?mode=academy&lesson=${encodeURIComponent(safeLesson)}`
          : '/play?mode=academy'
      }
    />
  );
}
