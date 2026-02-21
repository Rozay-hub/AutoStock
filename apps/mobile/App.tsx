import React from 'react';
import { ActivityIndicator, View, Text, useWindowDimensions, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from './src/context/AuthContext';
import { LoginScreen } from './src/screens/LoginScreen';
import { RegisterScreen } from './src/screens/RegisterScreen';
import { EmployeeRegisterScreen } from './src/screens/EmployeeRegisterScreen';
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
import { getApiUrl } from './src/lib/api';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const headerStyle = {
  backgroundColor: '#ffffff',
  elevation: 0,
  shadowOpacity: 0,
  borderBottomWidth: 1,
  borderBottomColor: '#f0f1f3',
};

function TabIcon({ icon, focused }: { icon: string; focused: boolean }) {
  return (
    <Text style={{ fontSize: 22, opacity: focused ? 1 : 0.5 }}>{icon}</Text>
  );
}

function MainTabs() {
  const { user } = useAuth();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  return (
    <Tab.Navigator
      screenOptions={{
        tabBarActiveTintColor: '#0b6ef9',
        tabBarInactiveTintColor: '#9ca3af',
        tabBarLabelStyle: {
          fontSize: isTablet ? 13 : 11,
          fontWeight: '600',
          marginTop: -2,
        },
        tabBarIconStyle: {
          marginBottom: -4,
        },
        tabBarStyle: {
          height: Platform.OS === 'android' ? 64 : 84,
          paddingTop: 6,
          paddingBottom: Platform.OS === 'android' ? 10 : 28,
          backgroundColor: '#ffffff',
          borderTopWidth: 1,
          borderTopColor: '#e5e7eb',
          elevation: 8,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.06,
          shadowRadius: 8,
        },
        headerStyle,
        headerTitleStyle: {
          fontWeight: '700',
          color: '#0c1220',
          fontSize: isTablet ? 20 : 17,
        },
      }}
    >
            <Tab.Screen
        name="Dashboard"
        component={user?.role === 'owner' ? DashboardScreen : EmployeeHomeScreen}
        options={{
          tabBarLabel: 'Home',
          tabBarIcon: ({ focused }) => <TabIcon icon="🏠" focused={focused} />,
        }}
      />
      <Tab.Screen
        name="NewSale"
        component={NewSaleScreen}
        options={{
          title: 'New Sale',
          tabBarLabel: 'Sell',
          tabBarIcon: ({ focused }) => <TabIcon icon="💰" focused={focused} />,
        }}
      />
      <Tab.Screen
        name="Products"
        component={ProductsScreen}
        options={{
          tabBarLabel: 'Products',
          tabBarIcon: ({ focused }) => <TabIcon icon="📦" focused={focused} />,
        }}
      />
      <Tab.Screen
        name="History"
        component={SalesHistoryScreen}
        options={{
          title: 'Sales History',
          tabBarLabel: 'Sales',
          tabBarIcon: ({ focused }) => <TabIcon icon="📋" focused={focused} />,
        }}
      />
      {user?.role === 'owner' && (
        <Tab.Screen
          name="Customers"
          component={CustomersScreen}
          options={{
            title: 'Customers',
            tabBarLabel: 'Customers',
            tabBarIcon: ({ focused }) => <TabIcon icon="👥" focused={focused} />,
          }}
        />
      )}
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          tabBarLabel: 'More',
          tabBarIcon: ({ focused }) => <TabIcon icon="⚙️" focused={focused} />,
        }}
      />
    </Tab.Navigator>
  );
}

function RootNavigator() {
  const { user, isInitialized } = useAuth();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  if (!isInitialized) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f5f7fb' }}>
        <Text style={{ fontSize: 28, fontWeight: '700', color: '#0b6ef9', marginBottom: 16 }}>AutoStock</Text>
        <ActivityIndicator size="large" color="#0b6ef9" />
      </View>
    );
  }

  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle,
        headerTitleStyle: {
          fontWeight: '700',
          color: '#0c1220',
          fontSize: isTablet ? 20 : 17,
        },
        headerBackTitle: 'Back',
        headerTintColor: '#0b6ef9',
      }}
    >
      {user ? (
        <>
          <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
          <Stack.Screen name="SaleDetail" component={SaleDetailScreen} options={{ title: 'Receipt' }} />
          <Stack.Screen name="EngineTypes" component={EngineTypesScreen} options={{ title: 'Engine Types' }} />
          <Stack.Screen name="Sets" component={SetsScreen} options={{ title: 'Sets' }} />
          <Stack.Screen name="Reports" component={ReportsScreen} options={{ title: 'Reports' }} />
          <Stack.Screen name="Reconciliation" component={ReconciliationScreen} options={{ title: 'Reconciliation' }} />
          <Stack.Screen name="BusinessSettings" component={BusinessSettingsScreen} options={{ title: 'Business Settings' }} />
          <Stack.Screen name="Employees" component={EmployeesScreen} options={{ title: 'Employees' }} />
          <Stack.Screen name="VariantLabels" component={VariantLabelsScreen} options={{ title: 'Variant Labels' }} />
        </>
      ) : (
        <>
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
          <Stack.Screen name="Register" component={RegisterScreen} options={{ headerShown: false }} />
          <Stack.Screen name="EmployeeRegister" component={EmployeeRegisterScreen} options={{ headerShown: false }} />
        </>
      )}
    </Stack.Navigator>
  );
}

export default function App() {
  React.useEffect(() => {
    console.log(`[AutoStock Mobile] API base URL (startup): ${getApiUrl()}`);
  }, []);

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <NavigationContainer>
          <StatusBar style="dark" />
          <RootNavigator />
        </NavigationContainer>
      </AuthProvider>
    </SafeAreaProvider>
  );
}



