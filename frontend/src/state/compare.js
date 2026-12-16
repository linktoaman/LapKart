import { createContext, useContext, useReducer } from 'react';

const limit = 3;
const initialState = { ids: [], notice: null, noticeVersion: 0 };

function reduceCompare(state, { type, id, ids, name }) {
  if (type === 'reconcile') {
    const remaining = state.ids.filter((selected) => !ids.includes(selected));
    if (remaining.length === state.ids.length) {
      return state;
    }
    return {
      ...state, ids: remaining, notice: 'Unavailable laptops were removed from your shortlist.',
    };
  }
  if (type === 'remove' || state.ids.includes(id)) {
    return { ...state, ids: state.ids.filter((selected) => selected !== id), notice: null };
  }
  if (state.ids.length === limit) {
    return {
      ...state,
      notice: `Could not add ${name}. You can compare up to three laptops. Remove one first.`,
      noticeVersion: state.noticeVersion + 1,
    };
  }
  return { ...state, ids: [...state.ids, id], notice: null };
}

export const CompareContext = createContext(null);

export function useCompare() {
  return useContext(CompareContext);
}

export function useCompareState() {
  const [state, dispatch] = useReducer(reduceCompare, initialState);
  return { ...state, dispatch };
}
