import React, { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { LoginScreen } from './src/screens/LoginScreen';
import { RegisterScreen } from './src/screens/RegisterScreen';
import { EmployeeRegisterScreen } from './src/screens/EmployeeRegisterScreen';
import { OnboardingWizardScreen } from './src/screens/OnboardingWizardScreen';
import { DeviceRevokedScreen } from './src/screens/DeviceRevokedScreen';
import { getOne, run } from './src/lib/db';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { EmployeeHomeScreen } from './src/screens/EmployeeHomeScreen';
import { NewSaleScreen } from './src/screens/NewSaleScreen';
import { ProductsScreen } from './src/screens/ProductsScreen';
import { SalesHistoryScreen } from './src/screens/SalesHistoryScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { SaleDetailScreen } from './src/screens/SaleDetailScreen';
import { EngineTypesScreen } from './src/screens/EngineTypesScreen';
import { SetsScreen } from './src/screens/SetsScreen';
import { ReportsScreen } from './src/screens/ReportsScreen';
import { ReconciliationScreen } from './src/screens/ReconciliationScreen';
import { BusinessSettingsScreen } from './src/screens/BusinessSettingsScreen';
import { EmployeesScreen } from './src/screens/EmployeesScreen';
import { VariantLabelsScreen } from './src/screens/VariantLabelsScreen';
import { CustomersScreen } from './src/screens/CustomersScreen';
import { CatalogScreen } from './src/screens/CatalogScreen';
import { SyncCenterScreen } from './src/screens/SyncCenterScreen';
import { ForgotPasswordScreen } from './src/screens/ForgotPasswordScreen';
import { ChangePasswordScreen } from './src/screens/ChangePasswordScreen';
import { BackupRestoreScreen } from './src/screens/BackupRestoreScreen';
import { getApiUrl } from './src/lib/api';
import { getSyncStatus, type SyncStatus } from './src/lib/sync-engine';
import { AppTabBar } from './src/components/layout/AppTabBar';
import { colorTokens, touchTokens, typographyTokens } from './src/theme/tokens';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App crashed:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: '#F2F1EE' }}>
          <Text style={{ fontSize: 20, fontWeight: '700', color: '#B23A24', marginBottom: 12 }}>This screen crashed. Your data is safe.</Text>
          <Text style={{ fontSize: 14, color: '#75726C', textAlign: 'center', marginBottom: 24 }}>{this.state.error.message}</Text>
          <TouchableOpacity
            onPress={() => this.setState({ error: null })}
            style={{ paddingHorizontal: 24, paddingVertical: 12, backgroundColor: '#151513', borderRadius: 6 }}
          >
            <Text style={{ color: '#fff', fontWeight: '600' }}>Reload</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return this.props.children;
  }
}

const NAV_HEADER_STYLE = {
  backgroundColor: colorTokens.panelSurface,
  elevation: 0,
  shadowOpacity: 0,
  borderBottomWidth: 1,
  borderBottomColor: colorTokens.borderSubtle,
};

const TAB_BADGE_STYLE = {
  backgroundColor: colorTokens.warning,
  color: '#ffffff',
  fontWeight: '700' as const,
};

const APP_THEME = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colorTokens.brandPrimary,
    background: colorTokens.surfaceBase,
    card: colorTokens.panelSurface,
    text: colorTokens.textPrimary,
    border: colorTokens.borderDefault,
    notification: colorTokens.warning,
  },
};

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

function TabIcon({
  name,
  activeName,
  focused,
}: {
  name: IoniconName;
  activeName?: IoniconName;
  focused: boolean;
}) {
  return (
    <View style={[styles.tabIconShell, focused ? styles.tabIconShellActive : styles.tabIconShellIdle]}>
      <Ionicons
        name={focused && activeName ? activeName : name}
        size={22}
        color={focused ? colorTokens.brandPrimary : colorTokens.textDim}
      />
    </View>
  );
}

function SyncStatusPill({ status, onPress }: { status: SyncStatus; onPress: () => void }) {
  const dotStyle = !status.isOnline
    ? styles.syncDotOffline
    : (status.failedCount > 0 || status.conflictCount > 0)
      ? styles.syncDotError
      : status.pendingCount > 0
        ? styles.syncDotWarning
        : styles.syncDotSuccess;
  return (
    <TouchableOpacity style={styles.syncPill} onPress={onPress} activeOpacity={0.8}>
      <View style={[styles.syncDot, dotStyle]} />
      <Text style={styles.syncPillText}>
        {!status.isOnline
          ? 'Offline'
          : status.isSyncing
            ? 'Syncing'
            : (status.failedCount > 0 || status.conflictCount > 0)
              ? 'Sync problem'
              : status.pendingCount > 0
                ? `${status.pendingCount} pending`
                : 'All synced'}
      </Text>
    </TouchableOpacity>
  );
}

function SyncTopBar({
  status,
  variant,
}: {
  status: SyncStatus;
  variant: 'offline' | 'pending' | 'error' | 'synced';
}) {
  // When everything is synced there's nothing to say, so the bar stays out of the way.
  if (variant === 'synced') return null;
  const statusText = variant === 'offline'
    ? `Offline. Saving on this phone${status.pendingCount > 0 ? ` · ${status.pendingCount} waiting` : ''}`
    : variant === 'error'
      ? `${status.failedCount} ${status.failedCount === 1 ? 'change' : 'changes'} didn't send. Open More → Sync.`
    : `Sending ${status.pendingCount} ${status.pendingCount === 1 ? 'change' : 'changes'}`;
  return (
    <View
      style={[
        styles.syncTopBar,
        variant === 'error'
          ? styles.syncTopBarError
          : styles.syncTopBarWarning,
      ]}
    >
      <Text style={styles.syncTopBarText}>{statusText}</Text>
    </View>
  );
}

function MainTabs() {
  const { user, businessName } = useAuth();
  const { width, height } = useWindowDimensions();
  // Tablets held sideways get a desktop-style side bar instead of the bottom bar.
  const wide = width >= 900 && width > height;
  const insets = useSafeAreaInsets();
  const isTablet = width >= 768;
  const isLandscape = width > height;
  const isPhoneLandscape = isLandscape && !isTablet;
  const [syncStatus, setSyncStatus] = React.useState<SyncStatus>(getSyncStatus());
  const [showSyncedPulse, setShowSyncedPulse] = React.useState(false);
  const pulseTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasShownInitialPulseRef = React.useRef(false);
  const prevUnsyncedRef = React.useRef<boolean>(false);

  React.useEffect(() => {
    const id = setInterval(() => setSyncStatus(getSyncStatus()), 1500);
    return () => clearInterval(id);
  }, []);

  const clearPulseTimer = React.useCallback(() => {
    if (pulseTimeoutRef.current) {
      clearTimeout(pulseTimeoutRef.current);
      pulseTimeoutRef.current = null;
    }
  }, []);

  const triggerSyncedPulse = React.useCallback(() => {
    clearPulseTimer();
    setShowSyncedPulse(true);
    pulseTimeoutRef.current = setTimeout(() => {
      setShowSyncedPulse(false);
      pulseTimeoutRef.current = null;
    }, 1800);
  }, [clearPulseTimer]);

  React.useEffect(() => {
    return () => clearPulseTimer();
  }, [clearPulseTimer]);

  const isOnline = syncStatus.isOnline !== false;
  const hasPending = syncStatus.pendingCount > 0;
  const isUnsynced = !isOnline || hasPending;

  React.useEffect(() => {
    if (!hasShownInitialPulseRef.current && isOnline && !hasPending) {
      hasShownInitialPulseRef.current = true;
      triggerSyncedPulse();
    }

    if (prevUnsyncedRef.current && !isUnsynced) {
      triggerSyncedPulse();
    }

    if (isUnsynced) {
      setShowSyncedPulse(false);
      clearPulseTimer();
    }

    prevUnsyncedRef.current = isUnsynced;
  }, [isOnline, hasPending, isUnsynced, triggerSyncedPulse, clearPulseTimer]);

  const hasErrors = syncStatus.failedCount > 0 || syncStatus.conflictCount > 0;
  const topBarVariant: 'offline' | 'pending' | 'error' | 'synced' | null = !isOnline
    ? 'offline'
    : hasErrors
      ? 'error'
    : hasPending
      ? 'pending'
      : showSyncedPulse
        ? 'synced'
        : null;

  const labelStyle = isTablet ? styles.tabLabelTablet : styles.tabLabelPhone;
  const headerTitleStyle = isTablet ? styles.headerTitleTablet : styles.headerTitlePhone;
  const isTabletLandscape = isTablet && isLandscape;
  const tabBarBaseStyle = isTabletLandscape ? styles.tabBarTabletLandscape : isTablet ? styles.tabBarTablet : isPhoneLandscape ? styles.tabBarLandscape : styles.tabBarPhone;
  const tabBarStyle = [tabBarBaseStyle, { paddingBottom: Math.max(isPhoneLandscape ? 2 : 8, insets.bottom), paddingHorizontal: isPhoneLandscape ? 16 : 10 }];

  return (
    // Every tab clears the phone's status bar (clock, battery) here, whether or not
    // the sync bar is showing, including Home, which has no header of its own.
    <View style={[styles.tabsShell, { paddingTop: insets.top }]}>
      {topBarVariant ? <SyncTopBar status={syncStatus} variant={topBarVariant} /> : null}
      <View style={styles.tabsBody}>
        <Tab.Navigator
          tabBar={(props) => (
            <AppTabBar
              {...props}
              wide={wide}
              bottomInset={insets.bottom}
              syncStatus={syncStatus}
              businessName={businessName}
              userName={user?.full_name || null}
            />
          )}
          screenOptions={({ navigation }) => ({
            tabBarPosition: wide ? 'left' : 'bottom',
            tabBarActiveTintColor: colorTokens.brandPrimary,
            tabBarInactiveTintColor: colorTokens.textDim,
            tabBarLabelStyle: labelStyle,
            tabBarIconStyle: styles.tabIconOffset,
            tabBarStyle,
            tabBarItemStyle: styles.tabBarItem,
            tabBarHideOnKeyboard: true,
            tabBarShowLabel: !isPhoneLandscape,
            headerStyle: NAV_HEADER_STYLE,
            // The shell below already pads for the status bar, so headers don't add it again.
            headerStatusBarHeight: 0,
            headerTitleStyle,
            headerRight: () => wide ? null : (
              <SyncStatusPill
                status={syncStatus}
                onPress={() => (navigation as any).navigate('SyncCenter')}
              />
            ),
          })}
        >
          <Tab.Screen
            name="Dashboard"
            component={user?.role === 'owner' ? DashboardScreen : EmployeeHomeScreen}
            options={{
              headerShown: false,
              tabBarLabel: 'Home',
              tabBarIcon: ({ focused }) => <TabIcon name="home-outline" activeName="home" focused={focused} />,
            }}
          />
          <Tab.Screen
            name="NewSale"
            component={NewSaleScreen}
            options={{
              title: 'New sale',
              tabBarLabel: 'Sell',
              tabBarIcon: ({ focused }) => <TabIcon name="card-outline" activeName="card" focused={focused} />,
              tabBarBadge: syncStatus.pendingCount > 0 ? syncStatus.pendingCount : undefined,
              tabBarBadgeStyle: TAB_BADGE_STYLE,
            }}
          />
          <Tab.Screen
            name="Products"
            component={ProductsScreen}
            options={{
              title: 'Parts',
              tabBarLabel: 'Parts',
              tabBarIcon: ({ focused }) => <TabIcon name="cube-outline" activeName="cube" focused={focused} />,
            }}
          />
          <Tab.Screen
            name="History"
            component={SalesHistoryScreen}
            options={{
              title: 'Sales',
              tabBarLabel: 'Sales',
              tabBarIcon: ({ focused }) => <TabIcon name="receipt-outline" activeName="receipt" focused={focused} />,
            }}
          />
          <Tab.Screen
            name="Settings"
            component={SettingsScreen}
            options={{
              title: 'More',
              tabBarLabel: 'More',
              tabBarIcon: ({ focused }) => <TabIcon name="settings-outline" activeName="settings" focused={focused} />,
              tabBarBadge: syncStatus.pendingCount > 0 ? syncStatus.pendingCount : undefined,
              tabBarBadgeStyle: TAB_BADGE_STYLE,
            }}
          />
        </Tab.Navigator>
      </View>
    </View>
  );
}

function RootNavigator() {
  const { user, businessId, isInitialized, isOffline } = useAuth();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isTablet = width >= 768;
  const headerTitleStyle = isTablet ? styles.headerTitleTablet : styles.headerTitlePhone;
  const [syncStatus, setSyncStatus] = React.useState<SyncStatus>(getSyncStatus());
  const [needsOnboarding, setNeedsOnboarding] = React.useState(false);
  const [onboardingChecked, setOnboardingChecked] = React.useState(false);
  const [deviceRevoked, setDeviceRevoked] = React.useState(false);

  React.useEffect(() => {
    const id = setInterval(() => setSyncStatus(getSyncStatus()), 1500);
    return () => clearInterval(id);
  }, []);

  // Check onboarding status when user logs in (employees skip onboarding)
  React.useEffect(() => {
    if (user && businessId) {
      if (user.role === 'employee') {
        setNeedsOnboarding(false);
        setOnboardingChecked(true);
        return;
      }
      try {
        const row = getOne<{ onboarding_complete: number }>(
          'SELECT onboarding_complete FROM businesses WHERE id = ?', [businessId]
        );
        if (!row || row.onboarding_complete !== 1) {
          // Online-authenticated owner: business exists on server, mark complete
          if (!isOffline) {
            try { run('UPDATE businesses SET onboarding_complete = 1 WHERE id = ?', [businessId]); } catch {}
            setNeedsOnboarding(false);
          } else {
            setNeedsOnboarding(true);
          }
        } else {
          setNeedsOnboarding(false);
        }
      } catch {
        setNeedsOnboarding(false);
      }
      setOnboardingChecked(true);
    } else {
      setOnboardingChecked(true);
      setNeedsOnboarding(false);
    }
  }, [user, businessId, isOffline]);

  if (!isInitialized || (user && !onboardingChecked)) {
    return (
      <View style={styles.bootContainer}>
        <Text style={styles.bootBrand}>AutoStock</Text>
        <ActivityIndicator size="large" color={colorTokens.brandPrimary} />
      </View>
    );
  }

  if (deviceRevoked) {
    return <DeviceRevokedScreen />;
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Navigator
      screenOptions={({ navigation }) => ({
        headerStyle: NAV_HEADER_STYLE,
        headerTitleStyle,
        headerTintColor: colorTokens.brandPrimary,
        // Our own back button. The system one drew as an empty bubble on newer iPhones,
        // because the screen behind (the tabs) has no header to take its label from.
        headerBackVisible: false,
        headerLeft: () =>
          navigation.canGoBack() ? (
            <TouchableOpacity
              onPress={() => navigation.goBack()}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Back"
              style={styles.headerBack}
            >
              <Ionicons name="chevron-back" size={22} color={colorTokens.brandPrimary} />
              <Text style={styles.headerBackText}>Back</Text>
            </TouchableOpacity>
          ) : null,
      })}
    >
      {user ? (
        needsOnboarding ? (
          <Stack.Screen
            name="Onboarding"
            options={{ headerShown: false }}
          >
            {(props) => (
              <OnboardingWizardScreen
                {...props}
                onComplete={() => setNeedsOnboarding(false)}
              />
            )}
          </Stack.Screen>
        ) : (
          <>
            <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
            <Stack.Screen name="SaleDetail" component={SaleDetailScreen} options={{ title: 'Receipt' }} />
            <Stack.Screen name="EngineTypes" component={EngineTypesScreen} options={{ title: 'Engines' }} />
            <Stack.Screen name="Sets" component={SetsScreen} options={{ title: 'Sets' }} />
            <Stack.Screen name="Reports" component={ReportsScreen} options={{ title: 'Reports' }} />
            <Stack.Screen name="Reconciliation" component={ReconciliationScreen} options={{ title: 'Stock check' }} />
            <Stack.Screen name="BusinessSettings" component={BusinessSettingsScreen} options={{ title: 'Business' }} />
            <Stack.Screen name="Employees" component={EmployeesScreen} options={{ title: 'Staff' }} />
            <Stack.Screen name="VariantLabels" component={VariantLabelsScreen} options={{ title: 'Sizes' }} />
            <Stack.Screen name="Customers" component={CustomersScreen} options={{ title: 'Customers & credit' }} />
            <Stack.Screen name="Catalog" component={CatalogScreen} options={{ title: 'Bearing catalogue' }} />
            <Stack.Screen name="SyncCenter" component={SyncCenterScreen} options={{ title: 'Sync' }} />
            <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} options={{ title: 'Change password' }} />
            <Stack.Screen name="BackupRestore" component={BackupRestoreScreen} options={{ title: 'Backup' }} />
          </>
        )
      ) : (
        <>
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Register" component={RegisterScreen} options={{ headerShown: false }} />
          <Stack.Screen name="EmployeeRegister" component={EmployeeRegisterScreen} options={{ headerShown: false }} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ headerShown: false }} />
        </>
      )}
    </Stack.Navigator>
    </View>
  );
}

export default function App() {
  React.useEffect(() => {
    console.log(`[AutoStock Mobile] API base URL (startup): ${getApiUrl()}`);
  }, []);

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <AuthProvider>
          <NavigationContainer theme={APP_THEME}>
            <StatusBar style="dark" />
            <RootNavigator />
          </NavigationContainer>
        </AuthProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  bootContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colorTokens.surfaceBase,
  },
  bootBrand: {
    fontSize: 28,
    fontWeight: '700',
    color: colorTokens.brandPrimary,
    marginBottom: 16,
  },
  headerBack: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, paddingRight: 8, marginLeft: Platform.OS === 'ios' ? -6 : 0 },
  headerBackText: { fontSize: 16, color: colorTokens.brandPrimary, fontWeight: '500' },
  tabsShell: { flex: 1, backgroundColor: colorTokens.surfaceBg },
  tabsBody: { flex: 1 },
  syncTopBar: {
    height: 24,
    paddingHorizontal: 24,
    justifyContent: 'center',
    borderBottomWidth: 1,
  },
  syncTopBarOnline: {
    backgroundColor: colorTokens.success,
    borderBottomColor: colorTokens.success,
  },
  syncTopBarWarning: {
    backgroundColor: colorTokens.signalSoft,
    borderBottomColor: '#EFB451',
  },
  syncTopBarText: {
    fontSize: typographyTokens.meta,
    fontWeight: '600',
    color: '#8F5207',
  },
  headerTitlePhone: {
    fontWeight: '700',
    color: colorTokens.textPrimary,
    fontSize: 17,
  },
  headerTitleTablet: {
    fontWeight: '700',
    color: colorTokens.textPrimary,
    fontSize: 20,
  },
  tabBarPhone: {
    height: Platform.OS === 'android' ? 86 : 92,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'android' ? 10 : 12,
    backgroundColor: colorTokens.panelSurface,
    borderTopWidth: 1,
    borderTopColor: colorTokens.borderDefault,
    elevation: 0,
  },
  tabBarLandscape: {
    height: Platform.OS === 'android' ? 52 : 56,
    paddingTop: 4,
    paddingBottom: 4,
    backgroundColor: colorTokens.panelSurface,
    borderTopWidth: 1,
    borderTopColor: colorTokens.borderDefault,
    elevation: 0,
  },
  tabBarTablet: {
    height: Platform.OS === 'android' ? 94 : 104,
    paddingTop: 8,
    paddingBottom: Platform.OS === 'android' ? 12 : 14,
    backgroundColor: colorTokens.panelSurface,
    borderTopWidth: 1,
    borderTopColor: colorTokens.borderDefault,
    elevation: 0,
  },
  tabBarTabletLandscape: {
    height: Platform.OS === 'android' ? 64 : 72,
    paddingTop: 6,
    paddingBottom: Platform.OS === 'android' ? 8 : 10,
    backgroundColor: colorTokens.panelSurface,
    borderTopWidth: 1,
    borderTopColor: colorTokens.borderDefault,
    elevation: 0,
  },
  tabBarItem: {
    minHeight: touchTokens.minTarget,
    paddingVertical: 2,
  },
  tabLabelPhone: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  tabLabelTablet: {
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
  },
  tabIconOffset: {
    marginBottom: 0,
  },
  tabIconShell: {
    width: touchTokens.tabIcon,
    height: touchTokens.tabIcon,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabIconShellActive: {
    backgroundColor: '#F2F1EE',
  },
  tabIconShellIdle: {
    backgroundColor: '#F2F1EE',
  },
  syncPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colorTokens.surfaceBase,
    borderWidth: 1,
    borderColor: colorTokens.borderDefault,
    marginRight: 4,
  },
  syncDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 6,
  },
  syncDotSuccess: { backgroundColor: colorTokens.success },
  syncDotError: { backgroundColor: colorTokens.danger },
  syncDotOffline: { backgroundColor: colorTokens.textDim },
  syncDotWarning: { backgroundColor: colorTokens.warning },
  syncTopBarError: {
    backgroundColor: '#FBEFEC',
    borderBottomColor: '#EBB2A5',
  },
  syncPillText: {
    fontSize: typographyTokens.meta,
    color: '#3D3B37',
    fontWeight: '700',
  },
});

