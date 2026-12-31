import type { InjectionKey } from 'vue'
import type { WheelSpec } from './momentWheel'

// Provided by one publish page. No callbacks or partial values enter storage or navigation.
export type PickMoment = (title: string, spec: WheelSpec, commit: (value: string) => void) => void
export const momentKey: InjectionKey<PickMoment> = Symbol('event time picker')
