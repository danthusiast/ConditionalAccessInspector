param prefix string
param location string = resourceGroup().location
param tenantId string
param testAppId string
param backendAppId string

module functionApp 'modules/function-app.bicep' = {
  name: 'functionAppDeploy'
  params: {
    prefix: prefix
    location: location
    tenantId: tenantId
    testAppId: testAppId
    backendAppId: backendAppId
    kvName: '${prefix}-kv'
  }
}

module staticWebApp 'modules/static-web-app.bicep' = {
  name: 'staticWebAppDeploy'
  dependsOn: [functionApp]
  params: {
    prefix: prefix
    location: location
    functionAppId: functionApp.outputs.functionAppId
    functionAppName: functionApp.outputs.functionAppName
  }
}

module keyVault 'modules/keyvault.bicep' = {
  name: 'keyVaultDeploy'
  dependsOn: [staticWebApp]
  params: {
    prefix: prefix
    location: location
    tenantId: tenantId
    functionAppPrincipalId: functionApp.outputs.functionAppPrincipalId
  }
}

output swaDefaultHostname string = staticWebApp.outputs.swaDefaultHostname
output functionAppName string = functionApp.outputs.functionAppName
output keyVaultName string = keyVault.outputs.keyVaultName
output keyVaultUri string = keyVault.outputs.keyVaultUri
