import {useCallback, useEffect} from 'react';
import {ActivityIndicator, AppState, Text, View} from 'react-native';
import type {ApiClient} from './api';
import {Button} from './Button';
import DealerBannerCarousel, {type DealerBanner} from './DealerBannerCarousel';
import {tradeType} from './trade-theme';
import {useResource} from './useResource';

export function DealerPromotions({api, token, onOpen}: {
  api: ApiClient; token: string; onOpen: (banner: DealerBanner) => void;
}) {
  const {state, retry} = useResource(useCallback(async signal =>
    await api.get('/banners/dealer/', signal, token) as {banners: DealerBanner[]}, [api, token]));
  useEffect(() => {
    const listener = AppState.addEventListener('change', status => {if (status === 'active') retry();});
    return () => listener.remove();
  }, [retry]);
  if (state.status === 'loading') return <ActivityIndicator accessibilityLabel="Loading promotions" />;
  if (state.status === 'error') return <View>
    <Text style={tradeType.meta}>Could not load promotions.</Text>
    <Button compact variant="tertiary" title="Retry promotions" onPress={retry} />
  </View>;
  if (!state.data.banners.length) return null;
  return <DealerBannerCarousel banners={state.data.banners} base={api.base}
    token={api.currentAccess(token)} onOpen={onOpen} />;
}
